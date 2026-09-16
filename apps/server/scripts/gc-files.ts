import { readdir, rm, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { closeDatabase, openDatabase } from '../src/db/client';
import { getEnv } from '../src/config/env';
import * as fileRepo from '../src/repositories/file.repo';
import { uploadsRoot } from '../src/lib/storage';

/**
 * 附件回收站清理（`pnpm gc:files`）。
 *
 * 干三件事：
 * 1. 删除「软删超过保留期」的物理文件与数据库记录；
 * 2. 删除上传中断留下的 `.part` 临时文件；
 * 3. 报告**孤儿文件**（磁盘上有、数据库里没有）。
 *
 * ⚠️ 第 3 项只报告、不删除。孤儿文件说明「有东西没清理干净」——
 * 那可能是程序缺陷，也可能是用户手工动过目录。此时静默删掉是最糟的选择：
 * 万一判断逻辑有错，删的就是用户唯一的一份数据。先让人看见，再决定怎么办。
 *
 * 运行：pnpm gc:files（加 --dry-run 只统计不删）
 */

/** 保留天数：与接口文档的「软删除后保留 7 天」一致 */
const RETENTION_DAYS = 7;

/** 临时文件的最大存活时间（毫秒）：超过即可认为是中断残留 */
const TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 是否只统计不执行 */
const dryRun = process.argv.includes('--dry-run');

/**
 * 把绝对路径转成相对 uploads 的路径。
 *
 * @param absolute 绝对路径
 * @returns 相对路径（统一用 `/` 分隔，与库中存储格式一致）
 */
function toStoragePath(absolute: string): string {
  return relative(uploadsRoot(), absolute).split('\\').join('/');
}

/**
 * 递归列出目录下的全部文件。
 *
 * @param dir 目录绝对路径
 * @returns 文件绝对路径列表
 */
async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = [];

  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    const child = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkFiles(child)));
    else if (entry.isFile()) out.push(child);
  }

  return out;
}

/**
 * 主流程。
 */
async function main(): Promise<void> {
  const env = getEnv();
  // 只需建立 sqlite 连接；drizzle 实例由仓储内的 getDb() 惰性创建
  openDatabase(env.DATA_DIR);

  const root = uploadsRoot();
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;

  console.log(`附件回收站清理${dryRun ? '（试运行，不删除任何东西）' : ''}`);
  console.log(`  上传目录：${root}`);
  console.log(`  保留期：  ${RETENTION_DAYS} 天\n`);

  /* ---- 1. 超期的软删文件 ---- */
  const expired = fileRepo.listExpired(cutoff);
  console.log(`[1] 超期软删记录：${expired.length} 条`);

  let freed = 0;
  const removedIds: string[] = [];

  for (const row of expired) {
    const absolute = join(root, row.storagePath);
    const info = await stat(absolute).catch(() => null);
    const size = info?.size ?? 0;

    if (dryRun) {
      console.log(`    · 将删除 ${row.storagePath}（${Math.round(size / 1024)} KB）`);
    } else {
      await rm(absolute, { force: true });
      removedIds.push(row.id);
      freed += size;
    }
  }

  if (!dryRun && removedIds.length > 0) {
    fileRepo.hardDelete(removedIds);
  }

  console.log(`    释放 ${(freed / 1024 / 1024).toFixed(2)} MB\n`);

  /* ---- 2. 中断残留的临时文件 ---- */
  const tempDir = join(root, '.tmp');
  const tempFiles = await walkFiles(tempDir);
  const stale = [];

  for (const absolute of tempFiles) {
    const info = await stat(absolute).catch(() => null);
    if (info && Date.now() - info.mtimeMs > TEMP_MAX_AGE_MS) stale.push(absolute);
  }

  console.log(`[2] 中断残留的临时文件：${stale.length} 个`);

  let tempFreed = 0;
  for (const absolute of stale) {
    const info = await stat(absolute).catch(() => null);
    tempFreed += info?.size ?? 0;
    if (dryRun) console.log(`    · 将删除 ${toStoragePath(absolute)}`);
    else await rm(absolute, { force: true });
  }

  console.log(`    释放 ${(tempFreed / 1024 / 1024).toFixed(2)} MB\n`);

  /* ---- 3. 孤儿文件（只报告） ---- */
  // allStoragePaths 包含已软删的记录：保留期内的文件仍在被引用，不能算孤儿
  const referenced = fileRepo.allStoragePaths();
  const onDisk = await walkFiles(root);
  const orphans = onDisk.filter((absolute) => {
    const relativePath = toStoragePath(absolute);
    if (relativePath.startsWith('.tmp/')) return false;
    return !referenced.has(relativePath);
  });

  // 先把全部孤儿的大小算出来再打印：只报「有几个」不够判断要不要处理，
  // 是 3 个 2KB 的碎片还是 3 个 200MB 的素材，处理优先级完全不同
  let orphanBytes = 0;
  for (const absolute of orphans) {
    const info = await stat(absolute).catch(() => null);
    orphanBytes += info?.size ?? 0;
  }

  console.log(
    `[3] 孤儿文件（磁盘有、数据库无）：${orphans.length} 个，共 ${(orphanBytes / 1024 / 1024).toFixed(2)} MB`,
  );

  for (const absolute of orphans.slice(0, 20)) {
    const info = await stat(absolute).catch(() => null);
    console.log(`    · ${toStoragePath(absolute)}（${Math.round((info?.size ?? 0) / 1024)} KB）`);
  }
  if (orphans.length > 20) console.log(`    · …另有 ${orphans.length - 20} 个`);
  if (orphans.length > 0) {
    console.log('    这些文件不会被自动删除：它们可能是一次程序缺陷的证据，');
    console.log('    也可能是你手工放进来的东西。确认无用后再手动清理。');
  }

  console.log(`\n完成。`);

  closeDatabase();
}

main().catch((error: unknown) => {
  console.error('清理失败：', error);
  process.exit(1);
});
