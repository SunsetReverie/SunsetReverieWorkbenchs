import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { getEnv } from '../src/config/env';
import {
  inspectBackup,
  listRestorableBackups,
  restoreBackup,
} from '../src/services/restore.service';

/**
 * 从备份恢复（`pnpm restore <备份文件>`）。
 *
 * ## 为什么这个脚本啰嗦，而备份脚本很简短
 *
 * 备份是**只读**的：做错了顶多多一个文件。恢复是唯一会覆盖用户全部数据的操作，
 * 而用它的人通常正因为数据没了而着急 —— 这种时刻最容易被误操作。
 * 因此这里把三件事都显式化：
 *
 * 1. **不替用户挑备份**：没给文件名就列出候选并要求指定，
 *    绝不默认选「最新的一份」—— 恢复错时间点等于把数据回退到别处；
 * 2. **先停服务的硬检查**：服务持有数据库连接，一边替换文件一边被写入，
 *    会得到一个「结构完整但内容错乱」的库，这种坏法比直接失败难查得多；
 * 3. **确认要手打**：非交互环境（CI、管道）必须显式给 `--yes`，
 *    不允许因为读不到输入就默认继续。
 *
 * 运行：
 *   pnpm restore              列出可选备份
 *   pnpm restore <文件名>      恢复该备份（会先显示摘要并要求确认）
 *   pnpm restore <文件名> --yes 跳过确认（供脚本使用）
 *   pnpm restore <文件名> --force 即使端口上有服务也继续（慎用）
 */

/** 参数 */
const args = process.argv.slice(2);

/** 目标文件名（第一个非选项参数） */
const targetArg = args.find((arg) => !arg.startsWith('-'));

/** 是否跳过确认 */
const assumeYes = args.includes('--yes') || args.includes('-y');

/** 是否只列出 */
const listOnly = args.includes('--list');

/** 是否无视「端口上似乎有服务」的检查 */
const force = args.includes('--force');

/** 迁移脚本目录 */
const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../migrations');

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
 * 检查某个端口上是否有人在监听。
 *
 * 用来近似判断「服务是不是还在跑」。刻意用端口探测而不是去找进程：
 * 跨平台找进程要读 `/proc` 或调 `ps`，两边的实现与权限问题都比
 * 「连一下端口」多得多，而这里只需要一个足够好的信号。
 *
 * @param host 主机
 * @param port 端口
 * @returns 是否可连接
 */
function isPortOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolvePromise) => {
    const socket = createConnection({ host, port });
    const done = (open: boolean): void => {
      socket.destroy();
      resolvePromise(open);
    };

    socket.setTimeout(500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

/**
 * 列出可恢复的备份。
 *
 * @param names 备份文件名
 */
function printBackups(names: string[]): void {
  if (names.length === 0) {
    console.log('没有可用的备份（先跑一次 `pnpm backup`）。');
    return;
  }

  console.log(`可用备份（共 ${names.length} 份，最新的在前）：\n`);
  for (const name of names) console.log(`    · ${name}`);
}

/**
 * 主流程。
 */
async function main(): Promise<void> {
  const env = getEnv();
  const names = await listRestorableBackups();

  if (listOnly || !targetArg) {
    printBackups(names);
    if (!targetArg && !listOnly) {
      console.log('\n用法：pnpm restore <备份文件名> [--yes] [--force]');
      console.log('恢复会覆盖当前数据，因此必须显式指定要恢复哪一份。');
    }
    return;
  }

  // ---- 定位备份包：允许只给文件名（在备份目录里找），也允许给完整路径 ----
  const fromBackupsDir = resolve(env.DATA_DIR, 'backups', targetArg);
  const archivePath = existsSync(fromBackupsDir) ? fromBackupsDir : resolve(targetArg);

  if (!existsSync(archivePath)) {
    console.error(`找不到备份：${targetArg}\n`);
    printBackups(names);
    process.exitCode = 1;
    return;
  }

  // ---- 服务在跑时拒绝执行 ----
  const running = await isPortOpen(env.HOST, env.PORT);
  if (running && !force) {
    console.error(
      `✗ 端口 ${env.HOST}:${env.PORT} 上似乎有服务在运行。\n\n` +
        '  服务持有数据库连接，一边替换文件一边被写入，会得到一个\n' +
        '  「结构完整但内容错乱」的数据库 —— 这种坏法比直接失败更难排查。\n\n' +
        '  请先停止服务再执行；确认端口上是别的东西时，可以加 --force。',
    );
    process.exitCode = 1;
    return;
  }
  if (running && force) {
    console.log('⚠ 端口上仍有服务（--force），继续执行。\n');
  }

  // ---- 先检查包：这一步不写任何线上位置 ----
  console.log('检查备份包…');
  const inspect = await inspectBackup(archivePath);

  console.log(`\n  文件：${archivePath}`);
  console.log(`  数据目录：${env.DATA_DIR}`);
  console.log(`  备份时间：${new Date(inspect.manifest.createdAt).toLocaleString('zh-CN')}`);
  console.log(`  数据库：${formatBytes(inspect.manifest.dbBytes)}（sha256 校验通过）`);
  console.log(`  附件：${inspect.uploadsCount} 个，${formatBytes(inspect.manifest.filesBytes)}`);
  console.log('\n  各表行数：');
  for (const [table, count] of Object.entries(inspect.manifest.counts)) {
    console.log(`      ${table.padEnd(20)} ${count}`);
  }

  // ---- 确认 ----
  if (!assumeYes) {
    if (!process.stdin.isTTY) {
      console.error(
        '\n✗ 当前不是交互终端，无法询问确认。\n' +
          '  确认要恢复时请显式加 --yes（不提供「读不到输入就继续」的默认行为）。',
      );
      process.exitCode = 1;
      return;
    }

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question('\n这会覆盖当前数据，输入 yes 继续：');
    rl.close();

    if (answer.trim().toLowerCase() !== 'yes') {
      console.log('已取消，未改动任何数据。');
      return;
    }
  }

  // ---- 执行 ----
  console.log('\n开始恢复…');
  const startedAt = Date.now();
  const result = await restoreBackup(archivePath, migrationsDir);

  console.log(`✓ 已恢复（耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒）\n`);

  if (result.migrations.length > 0) {
    console.log(`已应用 ${result.migrations.length} 个迁移：`);
    for (const name of result.migrations) console.log(`    · ${name}`);
  } else {
    console.log('数据库结构已是最新，无需迁移。');
  }

  // ---- 行数复核 ----
  const mismatched = result.counts.filter((item) => item.expected !== item.actual);

  console.log('\n行数复核（与备份时对比）：');
  for (const item of result.counts) {
    const mark = item.expected === item.actual ? '✓' : '✗';
    console.log(`    ${mark} ${item.table.padEnd(20)} ${item.actual} / ${item.expected}`);
  }

  if (mismatched.length > 0) {
    console.log(
      '\n⚠ 有表的行数与备份时不一致。\n' +
        '  数据已经就位、可以启动服务，但请先确认这些差异是否符合预期\n' +
        '  （旧备份经过迁移时，某些表的行数本来就会变化）。',
    );
  }

  // ---- 退路：一定要把回滚命令打印出来 ----
  console.log('\n旧数据没有被删除，仍在原目录：');
  console.log(`    数据库：${result.previousDbPath}`);
  if (result.previousUploadsPath) console.log(`    附件：  ${result.previousUploadsPath}`);

  const relativeDb = result.previousDbPath.slice(env.DATA_DIR.length + 1);
  console.log('\n要回滚到恢复之前，在数据目录下执行：');
  console.log(`    mv "${relativeDb}" app.db`);
  if (result.previousUploadsPath) {
    const relativeUploads = result.previousUploadsPath.slice(env.DATA_DIR.length + 1);
    console.log(`    rm -rf uploads && mv "${relativeUploads}" uploads`);
  }

  console.log('\n现在可以启动服务了。');
}

main().catch((error: unknown) => {
  console.error('\n恢复失败：', error instanceof Error ? error.message : error);
  console.error('当前数据未被覆盖，或旧数据仍在 .bak 文件中（见上方输出）。');
  process.exit(1);
});
