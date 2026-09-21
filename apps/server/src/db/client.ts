import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * SQLite 连接（Node 内置 `node:sqlite`）。
 *
 * 为什么不用 better-sqlite3：它是原生模块，Electron 打包时必须针对 ABI 重新编译。
 * `node:sqlite` 是 Node/Electron 内置能力，无需任何原生依赖 ——
 * 这正是本项目「纯 JS 依赖」纪律的关键一环。
 *
 * 注意：Node 24 下该模块仍会打印 ExperimentalWarning（功能可用）。
 *
 * ⚠️ 本文件是**唯一**创建数据库连接的地方。所有 SQL 只能出现在 repositories/ 目录，
 *    这样将来若要把 `node:sqlite` 换成别的驱动（例如 Drizzle 的 RC 驱动），
 *    改动范围被限制在仓储层，业务代码零改动。
 */

/** 连接单例 */
let db: DatabaseSync | null = null;

/**
 * 打开（或复用）数据库连接，并设置必需的 PRAGMA。
 *
 * @param dataDir 数据目录（开发期为 ./data，桌面端为 <userData>/workbench）
 * @returns SQLite 连接
 */
/**
 * 数据库文件的绝对路径。
 *
 * 单独导出是因为「救援重置」要整组删除 `app.db` / `-wal` / `-shm` 三个文件 ——
 * 在别处再写一遍 `join(dataDir, 'app.db')`，迟早会与这里分叉。
 *
 * @param dataDir 数据目录
 * @returns 数据库文件绝对路径
 */
export function databasePath(dataDir: string): string {
  return resolve(join(dataDir, 'app.db'));
}

export function openDatabase(dataDir: string): DatabaseSync {
  if (db) return db;

  const dbPath = databasePath(dataDir);
  mkdirSync(dirname(dbPath), { recursive: true });

  db = new DatabaseSync(dbPath);

  // journal_mode=WAL：读写并发更好，备份更安全（代价是多了 -wal / -shm 两个文件）
  db.exec('PRAGMA journal_mode = WAL;');
  // foreign_keys 在 SQLite 中**默认关闭**，不显式开启则 onDelete: Cascade 不生效，
  // 会出现「删了标签、关联表里还留着记录」的脏数据
  db.exec('PRAGMA foreign_keys = ON;');
  // 避免瞬时锁冲突直接抛错
  db.exec('PRAGMA busy_timeout = 5000;');
  // WAL 下的性能/安全平衡点
  db.exec('PRAGMA synchronous = NORMAL;');

  return db;
}

/**
 * 取得已打开的连接。
 *
 * @returns SQLite 连接
 * @throws 未先调用 openDatabase 时抛出
 */
export function getDatabase(): DatabaseSync {
  if (!db) throw new Error('数据库尚未初始化，请先调用 openDatabase()');
  return db;
}

/** 关闭连接（进程退出前调用；WAL 会在关闭时自动 checkpoint） */
export function closeDatabase(): void {
  if (!db) return;
  db.close();
  db = null;
}

/**
 * 执行一次一致性在线备份（`VACUUM INTO`）。
 *
 * ⚠️ WAL 模式下**不能直接复制 .db 文件** —— 会漏掉 `-wal` 中尚未落盘的数据，
 * 得到损坏或不完整的库。必须交给 SQLite 自己保证一致性。
 *
 * @param targetPath 备份文件的目标路径（不能已存在，SQLite 会报错）
 */
export function backupTo(targetPath: string): void {
  const database = getDatabase();
  mkdirSync(dirname(resolve(targetPath)), { recursive: true });
  // 路径走参数绑定，避免手拼字符串（虽然此处路径由内部分配，仍保持习惯）
  database.prepare('VACUUM INTO ?').run(targetPath);
}
