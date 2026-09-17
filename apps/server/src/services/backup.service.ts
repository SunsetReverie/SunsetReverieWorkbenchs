import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ERROR_CODES, type BackupEntry } from '@workbench/shared';
import { getEnv } from '../config/env';
import { backupTo, getDatabase } from '../db/client';
import { AppError } from '../lib/errors';
import { bufferEntry, fileEntry, writeTarGz, type TarEntry } from '../lib/tar';
import { uploadsRoot } from '../lib/storage';
import { getSettings } from './settings.service';

/**
 * 备份服务。
 *
 * 一致性由 SQLite 的 `VACUUM INTO` 保证（**不能直接复制 .db 文件** ——
 * WAL 模式下会漏掉尚未 checkpoint 的数据，得到一个看似正常但内容不全的库）。
 * 本层负责把它打包成可整体搬走的 `.tar.gz`，并维护保留策略。
 *
 * 包结构（见 docs/数据库设计.md §6.2）：
 * ```
 * workbench-20260916T101500.tar.gz
 * ├─ manifest.json   # 版本、时间、各表行数、db 校验和
 * ├─ app.db          # VACUUM INTO 快照
 * └─ uploads/…       # 附件原样打包
 * ```
 *
 * > 格式与文档的 `zip` 有一处刻意差异：改用 `.tar.gz`。
 * > 理由见 `lib/tar.ts` 的说明 —— Node 无内置 zip 写入器，
 * > 手写 zip 的 CRC32 / 中央目录 / zip64 任一处算错，
 * > 产出的都是「看起来正常、恢复时才发现坏掉」的包。
 */

/** 备份目录名 */
const BACKUPS_DIR_NAME = 'backups';

/** 备份文件名前缀 */
const PREFIX = 'workbench-';

/**
 * manifest 结构（同时是恢复时的校验依据）。
 *
 * 导出给恢复侧用：两边都靠它做校验，各写一份必然漂移。
 */
export interface BackupManifest {
  /** 应用版本 */
  version: string;
  /** 创建时刻（Unix 毫秒） */
  createdAt: number;
  /** 各表行数 */
  counts: Record<string, number>;
  /** app.db 快照的 sha256 —— 恢复前先校验，防止拿到半个包就覆盖线上数据 */
  dbSha256: string;
  /** 快照字节数 */
  dbBytes: number;
  /** 附件文件数与总字节数 */
  filesCount: number;
  filesBytes: number;
}

/** 备份目录的绝对路径 */
export function backupsRoot(): string {
  return join(getEnv().DATA_DIR, BACKUPS_DIR_NAME);
}

/**
 * 是否有备份正在进行。
 *
 * 手动备份与自动备份共用这一个标志 —— 保护要放在**资源所在的地方**，
 * 而不是放在调用方。两个 200MB 的备份同时跑，既争磁盘 IO，
 * 又可能在保留策略上互相删掉对方刚写的文件。
 */
let inFlight = false;

/**
 * 查询当前是否有备份在执行。
 *
 * @returns 是否进行中
 */
export function isBackupRunning(): boolean {
  return inFlight;
}

/**
 * 取最近一次备份的时间。
 *
 * ⚠️ 由**最新备份文件的 mtime 推导**，而不是另存一个 `backup.lastRunAt` 设置项。
 * 存时间戳会引入一种不一致：记录说「昨天备过」，但文件被删了 ——
 * 此时正确行为恰恰是重新备份，而记录会阻止它。
 * 「文件在不在」本身就是最可靠的判据。
 *
 * @returns 时间戳；从未备份过为 null
 */
export async function lastBackupAt(): Promise<number | null> {
  const backups = await listBackups();
  // listBackups 已按时间倒序
  return backups[0]?.createdAt ?? null;
}

/**
 * 把时间戳格式化成文件名用的紧凑形式（本地时区）。
 *
 * @param timestamp Unix 毫秒
 * @returns 形如 `20260916T101500`
 */
function stampOf(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => `${value}`.padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * 写进 manifest 的业务表白名单。
 *
 * 恢复时要按这份清单逐表比对行数，因此也必须导出 ——
 * 复制一份到恢复侧，迟早会出现「备份多写了一张表、恢复不校验它」的静默缺口。
 */
export const MANIFEST_TABLES = [
  'notes',
  'note_folders',
  'todos',
  'tags',
  'bookmarks',
  'bookmark_categories',
  'files',
  'file_folders',
  'pomodoro_sessions',
] as const;

/**
 * 取一个不会与已有文件冲突的备份名。
 *
 * ⚠️ 这一层不是多余的谨慎。文件名的时间戳只精确到**秒**，
 * 而一次备份在数据量小的时候只要 0.1 秒 —— 用户连点两次「立即备份」
 * 就会命中同一个名字，**后一次静默覆盖前一次**。
 * 备份本该是不可变的快照，覆盖掉一份就少一个回滚点，
 * 而且没有任何提示。
 *
 * @param root 备份目录
 * @param base 不含扩展名的基准名
 * @returns 可用的完整文件名
 */
async function uniqueFileName(root: string, base: string): Promise<string> {
  const first = `${base}.tar.gz`;
  if (!existsSync(join(root, first))) return first;

  // 冲突时加序号而不是加毫秒：序号能一眼看出「同一时刻的几份备份」，更好读
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}.tar.gz`;
    if (!existsSync(join(root, candidate))) return candidate;
  }

  // 同一秒内超过 99 份（现实中不可能）时退回毫秒，保证绝不覆盖
  return `${base}-${Date.now()}.tar.gz`;
}

/**
 * 统计各业务表的行数。
 *
 * 两个刻意的选择：
 *
 * 1. **用白名单而不是遍历 `sqlite_master`**：后者会把 `schema_migrations`、
 *    `search_index` 之类的内部表也算进来，恢复时比对不上，反而让人误以为备份坏了。
 * 2. **只做计数，不做校验和比对**：行数用于「恢复前后对账」，
 *    它不需要在备份时锁表；真正的完整性依据是 `dbSha256`。
 *
 * 表名直接拼进 SQL：它们全部来自上面的常量，不接受任何外部输入。
 *
 * @returns 表名 → 行数
 */
function countManifestTables(): Record<string, number> {
  const db = getDatabase();
  const counts: Record<string, number> = {};

  for (const table of MANIFEST_TABLES) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS value FROM "${table}"`).get() as
        { value: number } | undefined;
      counts[table] = Number(row?.value ?? 0);
    } catch {
      // 表不存在（比如某个模块还没建表）时记 0，而不是让整个备份失败 ——
      // 备份的价值远高于 manifest 里某一个数字的精确性
      counts[table] = 0;
    }
  }

  return counts;
}

/**
 * 递归收集 uploads 下的文件（跳过临时目录）。
 *
 * @param absoluteDir 当前目录绝对路径
 * @param prefix 归档内路径前缀
 * @returns 归档条目与统计
 */
async function collectUploads(
  absoluteDir: string,
  prefix: string,
): Promise<{ entries: TarEntry[]; count: number; bytes: number }> {
  const entries: TarEntry[] = [];
  let count = 0;
  let bytes = 0;

  let items;
  try {
    items = await readdir(absoluteDir, { withFileTypes: true });
  } catch {
    return { entries, count, bytes };
  }

  for (const item of items) {
    // `.tmp` 是上传中断的残留，没有任何备份价值；打进去只会让包变大
    if (item.name === '.tmp') continue;

    const absolute = join(absoluteDir, item.name);
    const name = `${prefix}/${item.name}`;

    if (item.isDirectory()) {
      const nested = await collectUploads(absolute, name);
      entries.push(...nested.entries);
      count += nested.count;
      bytes += nested.bytes;
      continue;
    }

    if (!item.isFile()) continue;

    const info = await stat(absolute).catch(() => null);
    if (!info) continue;

    entries.push(fileEntry(name, absolute, info.size, info.mtimeMs));
    count += 1;
    bytes += info.size;
  }

  return { entries, count, bytes };
}

/**
 * 创建一个备份。
 *
 * 流程刻意是「先写临时快照 → 打包 → 删除临时快照」：
 * 中途失败只会留下一个临时文件，不会产出一个**看起来完整但内容不全**的备份包。
 *
 * @returns 新备份的条目信息
 * @throws AppError(STORAGE_ERROR) 打包失败
 */
export async function createBackup(): Promise<BackupEntry> {
  if (inFlight) {
    throw new AppError(ERROR_CODES.CONFLICT, '已有备份正在进行，请稍后再试');
  }

  inFlight = true;
  try {
    const entry = await writeBackup();

    /*
     * 留痕。设计稿要求「成功 / 失败都要留痕」—— 备份是**没有反馈就不确定
     * 有没有发生**的操作：成功了没人知道，失败了也不知道，
     * 等到真需要恢复时才发现最近三个月一份都没成功。
     */
    recordBackupNotification(true, `已保存 ${Math.round(entry.bytes / 1024)} KB`);

    return entry;
  } catch (error) {
    recordBackupNotification(
      false,
      error instanceof Error ? error.message : '原因未知，详见服务端日志',
    );
    throw error;
  } finally {
    inFlight = false;
  }
}

/**
 * 写一条备份通知。
 *
 * ⚠️ 记账失败**绝不能**影响备份本身：备份的价值是磁盘上那个文件，
 * 而不是通知中心里的一行字。因此这里吞掉所有异常。
 *
 * 用动态 import 而不是顶部静态导入：备份模块会被迁移脚本、
 * 命令行工具（`pnpm backup`）直接引用，那些场景下没有通知中心，
 * 静态依赖会把整个 service 图拖进来。
 *
 * @param ok 是否成功
 * @param detail 补充说明
 */
function recordBackupNotification(ok: boolean, detail: string): void {
  void import('./notification.service')
    .then((module) => {
      module.createNotification({
        type: 'backup',
        title: ok ? '自动备份已完成' : '自动备份失败',
        body: detail,
      });
    })
    .catch(() => undefined);
}

/**
 * 实际的打包流程（并发保护之外的实现，见 `createBackup`）。
 *
 * @returns 新备份的条目信息
 * @throws AppError(STORAGE_ERROR) 快照或打包失败
 */
async function writeBackup(): Promise<BackupEntry> {
  const root = backupsRoot();
  await mkdir(root, { recursive: true });

  const now = Date.now();
  const fileName = await uniqueFileName(root, `${PREFIX}${stampOf(now)}`);
  const target = join(root, fileName);

  // 快照必须落在同一个磁盘上，且目标文件不能已存在（SQLite 会直接报错）
  const snapshot = join(root, `.snapshot-${now}.db`);

  try {
    backupTo(snapshot);
  } catch (error) {
    await rm(snapshot, { force: true });
    throw new AppError(
      ERROR_CODES.STORAGE_ERROR,
      `数据库快照失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    const snapshotBuffer = await readFile(snapshot);
    const dbSha256 = createHash('sha256').update(snapshotBuffer).digest('hex');

    const uploads = await collectUploads(uploadsRoot(), 'uploads');

    const manifest: BackupManifest = {
      version: '0.1.0',
      createdAt: now,
      counts: countManifestTables(),
      dbSha256,
      dbBytes: snapshotBuffer.length,
      filesCount: uploads.count,
      filesBytes: uploads.bytes,
    };

    const entries: TarEntry[] = [
      bufferEntry('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), now),
      fileEntry('app.db', snapshot, snapshotBuffer.length, now),
      ...uploads.entries,
    ];

    await writeTarGz(target, entries);

    const info = await stat(target);
    return { name: fileName, bytes: info.size, createdAt: now, manifest };
  } catch (error) {
    // 失败时把半个包删掉：留着会让人以为「有一份可用的备份」
    await rm(target, { force: true });
    throw new AppError(
      ERROR_CODES.STORAGE_ERROR,
      `备份打包失败：${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await rm(snapshot, { force: true });
  }
}

/**
 * 列出全部备份（按时间倒序）。
 *
 * @returns 备份条目
 */
export async function listBackups(): Promise<BackupEntry[]> {
  const root = backupsRoot();

  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }

  const entries: BackupEntry[] = [];

  for (const name of names) {
    // 只认最终产物：临时快照与半途中断的包不算备份
    if (!name.startsWith(PREFIX) || !name.endsWith('.tar.gz')) continue;

    const info = await stat(join(root, name)).catch(() => null);
    if (!info) continue;

    entries.push({ name, bytes: info.size, createdAt: info.mtimeMs, manifest: null });
  }

  return entries.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * 应用保留策略：只留最近 N 份。
 *
 * @param keepCount 保留份数
 * @returns 被删除的文件名
 */
export async function pruneBackups(keepCount: number): Promise<string[]> {
  const backups = await listBackups();
  const removed: string[] = [];

  for (const entry of backups.slice(Math.max(1, keepCount))) {
    await rm(join(backupsRoot(), entry.name), { force: true });
    removed.push(entry.name);
  }

  return removed;
}

/**
 * 备份目录占用的总字节数。
 *
 * @returns 字节数
 */
export async function backupsBytes(): Promise<number> {
  const backups = await listBackups();
  return backups.reduce((sum, entry) => sum + entry.bytes, 0);
}

/**
 * 按设置里的保留份数清理旧备份。
 *
 * @returns 被删除的文件名
 */
export async function pruneBySettings(): Promise<string[]> {
  const settings = getSettings();
  return pruneBackups(settings['backup.keepCount']);
}
