import { createHash } from 'node:crypto';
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

/** manifest 结构（同时是恢复时的校验依据） */
interface BackupManifest {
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

/** 写进 manifest 的业务表白名单 */
const MANIFEST_TABLES = [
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
  const root = backupsRoot();
  await mkdir(root, { recursive: true });

  const now = Date.now();
  const fileName = `${PREFIX}${stampOf(now)}.tar.gz`;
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
