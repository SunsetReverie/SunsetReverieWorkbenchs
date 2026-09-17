import { closeDatabase, openDatabase } from '../src/db/client';
import { getEnv } from '../src/config/env';
import {
  backupsRoot,
  listBackups,
  pruneBySettings,
  createBackup,
} from '../src/services/backup.service';

/**
 * 手动执行一次备份（`pnpm backup`）。
 *
 * 与服务端 `POST /system/backup` 走的是同一套逻辑 —— 脚本只是它的命令行入口。
 * 这点是有意为之：备份这种「出事时才会用」的功能，最怕的是
 * **界面上的路径与命令行路径是两份实现**，其中一份没人测过。
 *
 * 运行：pnpm backup
 */

/**
 * 把字节数格式化成可读文本。
 *
 * @param bytes 字节数
 * @returns 形如 `12.3 MB`
 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 主流程。
 */
async function main(): Promise<void> {
  const env = getEnv();
  openDatabase(env.DATA_DIR);

  console.log('开始备份…');
  console.log(`  数据目录：${env.DATA_DIR}`);
  console.log(`  备份目录：${backupsRoot()}\n`);

  const startedAt = Date.now();
  const entry = await createBackup();

  console.log(`✓ 已生成 ${entry.name}`);
  console.log(`  大小：${formatBytes(entry.bytes)}`);
  console.log(
    `  附件：${entry.manifest?.filesCount ?? 0} 个，${formatBytes(entry.manifest?.filesBytes ?? 0)}`,
  );
  console.log(`  数据库校验和：${entry.manifest?.dbSha256.slice(0, 16)}…`);

  const pruned = await pruneBySettings();
  if (pruned.length > 0) {
    console.log(`\n已清理 ${pruned.length} 份旧备份（超出保留份数）：`);
    for (const name of pruned) console.log(`    · ${name}`);
  }

  const remaining = await listBackups();
  console.log(`\n当前共 ${remaining.length} 份备份：`);
  for (const item of remaining.slice(0, 10)) {
    console.log(`    · ${item.name}（${formatBytes(item.bytes)}）`);
  }

  console.log(`\n耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒`);
  // 直接给出命令：出事时人才会来找它，此时不该再让人去翻文档
  console.log('恢复：pnpm restore（先停止服务；详见 docs/数据库设计.md §6.3）。');

  closeDatabase();
}

main().catch((error: unknown) => {
  console.error('备份失败：', error);
  process.exit(1);
});
