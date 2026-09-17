import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { ERROR_CODES } from '@workbench/shared';
import { getEnv } from '../config/env';
import { closeDatabase, openDatabase } from '../db/client';
import { migrate } from '../db/migrate';
import { AppError } from '../lib/errors';
import { uploadsRoot } from '../lib/storage';
import { readTarGz } from '../lib/tar';
import { MANIFEST_TABLES, type BackupManifest } from './backup.service';

/**
 * 从备份恢复（`pnpm restore`）。
 *
 * ## 这个文件的原则：**先全部校验，再动任何东西**
 *
 * 恢复是唯一会覆盖用户全部数据的操作，而用它的人正处于最慌的时候。
 * 因此顺序是刻意安排的：
 *
 * 1. 把包完整读一遍，算出 `app.db` 的 sha256 与 manifest 比对，并收齐附件；
 * 2. 全部核对通过之后，才去动线上文件；
 * 3. 动的时候**只改名、不删除**（旧库变成 `app.db.bak-<时间戳>`）。
 *
 * 任何一步失败都停在原地：旧数据要么原封不动，要么以 `.bak` 的形式还在，
 * 不会出现「一半新一半旧」这种最难受的状态。
 *
 * ## 与文档 §6.3 的两处对齐
 *
 * - 文档写的是 zip，实际产物是 `.tar.gz`（原因见 `lib/tar.ts`）。第 4 步
 *   「解压新库与 uploads/」由本文件完成，`migrate` 也在恢复过程中执行 ——
 *   旧备份可能是更早的 schema 版本，不迁移就会带着旧结构启动服务。
 */

/** 恢复之前的检查结果 */
export interface BackupInspection {
  /** 归档里的 manifest */
  manifest: BackupManifest;
  /** 实测的 app.db sha256 */
  actualDbSha256: string;
  /** 是否与 manifest 一致 */
  dbMatches: boolean;
  /** 归档里的附件条目数 */
  uploadsCount: number;
}

/** 恢复结果 */
export interface RestoreResult {
  /** 恢复的 manifest */
  manifest: BackupManifest;
  /** 旧库被改名到哪（回滚用） */
  previousDbPath: string;
  /** 旧附件目录被改名到哪；没被替换时为空串 */
  previousUploadsPath: string;
  /** 新应用的迁移 */
  migrations: string[];
  /** 各表行数与 manifest 的比对 */
  counts: Array<{ table: string; expected: number; actual: number }>;
}

/** 时间戳（用于备份文件名） */
function stamp(now: number): string {
  const date = new Date(now);
  const pad = (value: number): string => String(value).padStart(2, '0');

  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * 取数据库文件的路径。
 *
 * @returns 绝对路径
 */
function dbPath(): string {
  return join(getEnv().DATA_DIR, 'app.db');
}

/**
 * 检查一个备份包，**不写入任何线上位置**。
 *
 * 这是「先全部校验」里的那一步：包损坏、被改过、缺少 manifest 都在这里拦下，
 * 此时线上文件一个字节都没动。
 *
 * @param archivePath 归档绝对路径
 * @returns 检查结果
 * @throws AppError(BACKUP_INVALID) 包结构不对或校验和不符
 */
export async function inspectBackup(archivePath: string): Promise<BackupInspection> {
  let manifest: BackupManifest | null = null;
  let uploadsCount = 0;
  const hash = createHash('sha256');
  let dbBytes = 0;

  for await (const entry of readTarGz(archivePath)) {
    if (entry.name === 'manifest.json') {
      try {
        manifest = JSON.parse(entry.content.toString('utf8')) as BackupManifest;
      } catch {
        throw new AppError(ERROR_CODES.BACKUP_INVALID, '备份包里的 manifest.json 不是合法 JSON');
      }
      continue;
    }

    if (entry.name === 'app.db') {
      hash.update(entry.content);
      dbBytes += entry.content.length;
      continue;
    }

    if (entry.name.startsWith('uploads/')) uploadsCount += 1;
  }

  if (!manifest) {
    throw new AppError(ERROR_CODES.BACKUP_INVALID, '备份包里没有 manifest.json');
  }

  if (dbBytes === 0) {
    throw new AppError(ERROR_CODES.BACKUP_INVALID, '备份包里没有 app.db');
  }

  const actualDbSha256 = hash.digest('hex');

  return {
    manifest,
    actualDbSha256,
    dbMatches: actualDbSha256 === manifest.dbSha256,
    uploadsCount,
  };
}

/**
 * 从备份恢复数据目录。
 *
 * ## 调用前必须先停服务
 *
 * 本函数不会去检查服务是否在跑（那是 CLI 的职责，见 `scripts/restore.ts`）：
 * 服务进程持有数据库连接与文件句柄，一边替换文件一边被写入，
 * 得到的是一个结构完整但内容错乱的库。
 *
 * @param archivePath 归档绝对路径
 * @param migrationsDir 迁移脚本目录
 * @returns 恢复结果
 * @throws AppError(BACKUP_INVALID) 校验不通过
 */
export async function restoreBackup(
  archivePath: string,
  migrationsDir: string,
): Promise<RestoreResult> {
  const dataDir = getEnv().DATA_DIR;
  const now = Date.now();
  const inspect = await inspectBackup(archivePath);

  if (!inspect.dbMatches) {
    /*
     * 校验和不符意味着包里的 app.db 与备份时不是同一份 ——
     * 可能是传输损坏，也可能是被人改过。两种情况都绝不能覆盖线上数据：
     * 用户是**因为担心丢数据**才来恢复的，给他一个来路不明的库
     * 比直接失败严重得多。
     */
    throw new AppError(
      ERROR_CODES.BACKUP_INVALID,
      '备份校验失败：app.db 的 sha256 与 manifest 不一致，包可能已损坏或被修改。已中止，未改动任何数据。',
    );
  }

  // ---- 先全部解压到暂存目录，确认无误再替换 ----
  const staging = join(dataDir, `.restore-${now}`);
  await mkdir(staging, { recursive: true });

  try {
    const stagedDb = join(staging, 'app.db');
    const stagedUploads = join(staging, 'uploads');
    let wroteUploads = false;

    for await (const entry of readTarGz(archivePath)) {
      if (entry.name === 'app.db') {
        await writeFile(stagedDb, entry.content);
        continue;
      }

      if (entry.name.startsWith('uploads/')) {
        /*
         * 读取器已经拒绝过 `..` 与绝对路径，这里是第二道防线。
         *
         * 用 `relative()` 而不是拼 `'/'` 判断前缀：Windows 的分隔符是 `\`，
         * 拼斜杠的写法在那里会**永远通过**，防线等于没有。
         */
        const target = resolve(staging, entry.name);
        const within = relative(staging, target);
        if (within.startsWith('..') || resolve(staging, within) !== target) {
          throw new AppError(ERROR_CODES.BACKUP_INVALID, `备份包含不安全的路径：${entry.name}`);
        }

        await mkdir(join(target, '..'), { recursive: true });
        await writeFile(target, entry.content);
        wroteUploads = true;
      }
    }

    // ---- 到这里为止都只是写暂存目录，线上文件还没动过 ----

    const liveDb = dbPath();
    const backupDb = `${liveDb}.bak-${stamp(now)}`;

    // 只改名不删除：这是用户「恢复到一半发现不对」时唯一的退路
    await rename(liveDb, backupDb);

    await rename(stagedDb, liveDb);

    // ---- 迁移：旧备份可能是更早的 schema 版本 ----
    const db = openDatabase(dataDir);
    let migrations: string[] = [];

    try {
      migrations = migrate(db, migrationsDir);
    } finally {
      closeDatabase();
    }

    // ---- 附件：旧目录同样只改名不删除 ----
    const liveUploads = uploadsRoot();
    let previousUploadsPath = '';

    if (wroteUploads) {
      const backupUploads = `${liveUploads}.bak-${stamp(now)}`;
      const hasLiveUploads = await stat(liveUploads)
        .then(() => true)
        .catch(() => false);

      if (hasLiveUploads) {
        await rename(liveUploads, backupUploads);
        previousUploadsPath = backupUploads;
      }

      await cp(stagedUploads, liveUploads, { recursive: true });
    }

    // ---- 复核行数 ----
    const counts = await verifyCounts(inspect.manifest);

    return {
      manifest: inspect.manifest,
      previousDbPath: backupDb,
      previousUploadsPath,
      migrations,
      counts,
    };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/**
 * 复核各表行数与 manifest 是否一致。
 *
 * manifest 里的行数来自备份那一刻，因此它同时是「恢复是否真的成功」的
 * 唯一客观依据 —— 只看「文件替换完了」是不够的。
 *
 * 比对**不通过不抛错**：老库经过迁移后行数可能因数据迁移而变，
 * 而此刻数据已经就位、服务可以启动，把用户挡在这里没有好处。
 * 结果如实返回，由 CLI 打印成一张表，让调用者自己判断。
 *
 * @param manifest 备份 manifest
 * @returns 逐表比对结果
 */
async function verifyCounts(
  manifest: BackupManifest,
): Promise<Array<{ table: string; expected: number; actual: number }>> {
  const db = openDatabase(getEnv().DATA_DIR);
  const result: Array<{ table: string; expected: number; actual: number }> = [];

  try {
    for (const table of MANIFEST_TABLES) {
      const expected = manifest.counts[table] ?? 0;

      let actual = 0;
      try {
        const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as
          { c: number } | undefined;
        actual = row?.c ?? 0;
      } catch {
        // 老备份里可能有当前库已删除的表，跳过而不是崩掉
        continue;
      }

      result.push({ table, expected, actual });
    }
  } finally {
    closeDatabase();
  }

  return result;
}

/**
 * 列出可恢复的备份包。
 *
 * 由 CLI 用它来在「用户没指定文件名」时给出候选 ——
 * 绝不替用户挑一个：恢复错一份备份，等于把数据回退到另一个时间点。
 *
 * @returns 备份文件名列表（按名称倒序，即最新在前）
 */
export async function listRestorableBackups(): Promise<string[]> {
  const root = join(getEnv().DATA_DIR, 'backups');

  const names = await readdir(root).catch(() => [] as string[]);

  return names
    .filter((name) => name.endsWith('.tar.gz'))
    .sort()
    .reverse()
    .map((name) => basename(name));
}
