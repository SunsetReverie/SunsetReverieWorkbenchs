import { execFile } from 'node:child_process';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ERROR_CODES, type ResetDataResult, type SystemInfo } from '@workbench/shared';
import { describeEnv, getEnv } from '../config/env';
import { getDatabase } from '../db/client';
import { AppError } from '../lib/errors';
import { uploadsRoot } from '../lib/storage';
import * as fileRepo from '../repositories/file.repo';
import { clearAll } from '../repositories/search.repo';
import {
  backupsBytes,
  backupsRoot,
  createBackup,
  isBackupRunning,
  lastBackupAt,
  listBackups,
  pruneBySettings,
} from './backup.service';
import { nextBackupAt } from './backup-policy';
import { getSettings } from './settings.service';

/**
 * 系统信息、备份触发与危险操作。
 *
 * 这里的接口与业务模块的区别：它们**直接操作磁盘与进程**，
 * 因此每一个都把「能做什么」写死成枚举或白名单，不接受任意路径。
 */

/**
 * 取目录占用的字节数与文件数（递归）。
 *
 * @param dir 目录绝对路径
 * @returns 字节数与文件数
 */
async function dirUsage(dir: string): Promise<{ bytes: number; count: number }> {
  let bytes = 0;
  let count = 0;

  let items;
  try {
    items = await readdir(dir, { withFileTypes: true });
  } catch {
    return { bytes, count };
  }

  for (const item of items) {
    const absolute = join(dir, item.name);
    if (item.isDirectory()) {
      const nested = await dirUsage(absolute);
      bytes += nested.bytes;
      count += nested.count;
    } else if (item.isFile()) {
      const info = await stat(absolute).catch(() => null);
      bytes += info?.size ?? 0;
      count += 1;
    }
  }

  return { bytes, count };
}

/**
 * 取系统信息（设置页「数据与备份」面板）。
 *
 * @returns 路径、环境与存储占用
 */
export async function getSystemInfo(): Promise<SystemInfo> {
  const env = getEnv();
  const described = describeEnv(env);

  const [uploads, backups, backupsList, last] = await Promise.all([
    dirUsage(uploadsRoot()),
    backupsBytes(),
    listBackups(),
    lastBackupAt(),
  ]);

  const scheduleSettings = getSettings();
  const decision = {
    enabled: scheduleSettings['backup.autoEnabled'],
    frequency: scheduleSettings['backup.frequency'],
    lastBackupAt: last,
    now: Date.now(),
  };

  // 数据库体积把 -wal 也算上：WAL 模式下未 checkpoint 的数据还在那个文件里，
  // 只报主文件会让人觉得「怎么才这么小」
  const dbMain = await stat(join(env.DATA_DIR, 'app.db')).catch(() => null);
  const dbWal = await stat(join(env.DATA_DIR, 'app.db-wal')).catch(() => null);

  return {
    dataDir: env.DATA_DIR,
    uploadsDir: uploadsRoot(),
    backupsDir: backupsRoot(),
    databasePath: join(env.DATA_DIR, 'app.db'),
    host: env.HOST,
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    aiProvider: env.AI_PROVIDER,
    aiModel: env.AI_MODEL,
    aiApiKeyMasked: String(described.AI_API_KEY ?? '(未配置)'),
    storage: {
      databaseBytes: (dbMain?.size ?? 0) + (dbWal?.size ?? 0),
      uploadsBytes: uploads.bytes,
      backupsBytes: backups,
      uploadsCount: uploads.count,
      backupsCount: backupsList.length,
      trashedCount: fileRepo.trashedCount(),
    },
    backupSchedule: {
      enabled: decision.enabled,
      frequency: decision.frequency,
      lastBackupAt: last,
      nextBackupAt: nextBackupAt(decision),
      running: isBackupRunning(),
    },
  };
}

/**
 * 执行一次备份并应用保留策略。
 *
 * @returns 新备份与本次被清理的旧备份
 */
export async function runBackup(): Promise<{
  entry: Awaited<ReturnType<typeof createBackup>>;
  pruned: string[];
  total: number;
}> {
  const entry = await createBackup();
  const pruned = await pruneBySettings();
  const total = (await listBackups()).length;

  return { entry, pruned, total };
}

/**
 * 在系统文件管理器中打开某个目录。
 *
 * ⚠️ 入参是**枚举名**而不是路径。若接口接受任意路径，它就成了
 * 「让服务端在用户机器上打开任何目录」的入口；换成枚举后，
 * 能打开的范围由本文件的映射表固定，前端无法扩大。
 *
 * @param target 目录枚举名
 * @throws AppError(VALIDATION_FAILED) 枚举值非法
 * @throws AppError(STORAGE_ERROR) 当前平台不支持
 */
export async function revealDirectory(
  target: 'dataDir' | 'uploadsDir' | 'backupsDir',
): Promise<void> {
  const env = getEnv();
  const mapping = {
    dataDir: env.DATA_DIR,
    uploadsDir: uploadsRoot(),
    backupsDir: backupsRoot(),
  } as const;

  const path = mapping[target];
  if (!path) throw new AppError(ERROR_CODES.VALIDATION_FAILED, '不支持打开该目录');

  /**
   * 只支持 macOS 与 Windows。**Linux 下不做「猜一个文件管理器」的尝试** ——
   * 环境里有没有 xdg-open、它会不会因为桌面环境缺失而静默失败，都不可预测。
   * 与其返回一个「成功」但什么也没发生的结果，不如如实说不支持。
   */
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : null;
  if (!command) {
    throw new AppError(
      ERROR_CODES.STORAGE_ERROR,
      '当前系统不支持从应用内打开目录，请手动前往该路径',
    );
  }

  await new Promise<void>((resolve, reject) => {
    // 用 execFile 而不是 exec：不经过 shell，路径里的空格与特殊字符都不会被解释
    execFile(command, [path], (error) => (error ? reject(error) : resolve()));
  }).catch((error: unknown) => {
    throw new AppError(
      ERROR_CODES.STORAGE_ERROR,
      `打开目录失败：${error instanceof Error ? error.message : String(error)}`,
    );
  });
}

/** 可清空的业务表白名单（**绝不含 users / sessions / settings**） */
const RESETTABLE_TABLES = [
  'search_index',
  'pomodoro_sessions',
  'file_folders',
  'files',
  'bookmark_tags',
  'bookmarks',
  'bookmark_categories',
  'note_tags',
  'notes',
  'note_folders',
  'todo_tags',
  'todos',
  'tags',
] as const;

/**
 * 清空全部业务数据（危险操作）。
 *
 * 三个必须同时成立的保护：
 *
 * 1. **强制先备份**，且备份失败就中止 —— 没有退路的清空是不可接受的；
 * 2. **表白名单**，`users` / `sessions` / `settings` 不在其中。
 *    清空数据不该把用户锁在门外（那样只能去改数据库才能重新登录）；
 * 3. **整体在一个事务里**，中途失败全部回滚，不留半个清空状态。
 *
 * @returns 备份文件名、各表删除行数、清理的附件数
 * @throws AppError(STORAGE_ERROR) 备份失败（此时不会删除任何数据）
 */
export async function resetData(): Promise<ResetDataResult> {
  // ---- 1. 先备份，失败即中止 ----
  const backup = await createBackup();

  // ---- 2. 清空磁盘上的附件 ----
  let removedFiles = 0;
  try {
    const items = await readdir(uploadsRoot(), { withFileTypes: true });
    for (const item of items) {
      const absolute = join(uploadsRoot(), item.name);
      if (item.isDirectory() && item.name === '.tmp') {
        await rm(absolute, { recursive: true, force: true });
        continue;
      }
      if (item.isFile()) removedFiles += 1;
      await rm(absolute, { recursive: true, force: true });
    }
  } catch {
    // 目录不存在也算清空成功
  }

  // ---- 3. 在一个事务里删除业务表 ----
  const db = getDatabase();
  const deleted: Record<string, number> = {};

  db.exec('BEGIN');
  try {
    for (const table of RESETTABLE_TABLES) {
      try {
        const before = db.prepare(`SELECT COUNT(*) AS value FROM "${table}"`).get() as
          { value: number } | undefined;
        db.prepare(`DELETE FROM "${table}"`).run();
        deleted[table] = Number(before?.value ?? 0);
      } catch {
        // 表不存在就跳过：某个模块还没建表时不该让整个清空失败
        deleted[table] = 0;
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw new AppError(
      ERROR_CODES.STORAGE_ERROR,
      `清空失败且已回滚：${error instanceof Error ? error.message : String(error)}`,
    );
  }

  /*
   * 白名单里的 `search_index` 是普通表，而全文检索用的是**虚拟表**
   * （`search_fts`）—— 删前者不会连带清空后者，残留的行会让搜索
   * 命中的实体早已不存在。因此额外清一次。
   *
   * 放在事务之外：它只是幂等的清表操作，失败也不该回滚已经完成的清空。
   */
  clearAll();

  return { backupName: backup.name, deleted, removedFiles };
}
