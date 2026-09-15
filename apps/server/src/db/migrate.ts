import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

/**
 * 迁移 runner（生成与执行分离）。
 *
 * 为什么自己写而不是用 ORM 自带的 migrator：
 * `drizzle-orm/node-sqlite` 的迁移支持目前处于 RC，把「能否启动」押在它身上不划算。
 * SQL 文件本身与驱动无关，因此这里只做三件事：
 * 按版本排序、校验校验和、用事务包裹执行。
 */

/** 一条待执行的迁移 */
interface MigrationEntry {
  /** 版本标识（同时是幂等键，存在 schema_migrations.version） */
  version: string;
  /** SQL 文件绝对路径 */
  file: string;
}

/**
 * 收集迁移目录下的全部迁移，支持两种布局。
 *
 * drizzle-kit v1 已移除 `prefix: 'index'` 选项，只会产出
 * 「时间戳目录 + 内部 migration.sql」；而 `0001_init.sql` 是手写的扁平文件。
 * 两种布局都必须认，否则新迁移会被**静默跳过** ——
 * 表现为「迁移文件明明写了，库里却没这张表」，排查成本很高。
 *
 * 排序按版本名，`0001_init` 会排在任何 `2026…` 之前（'0' < '2'），
 * 因此手写的前缀编号与工具的时间戳能自然共存。
 *
 * @param dir 迁移目录
 * @returns 按版本升序排列的迁移列表
 */
function collectMigrations(dir: string): MigrationEntry[] {
  const entries: MigrationEntry[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.sql')) {
      entries.push({ version: entry.name.replace(/\.sql$/, ''), file: join(dir, entry.name) });
      continue;
    }

    // drizzle-kit 的目录式布局：<时间戳_名称>/migration.sql
    // 同级还有 meta/ 快照目录，它不含 migration.sql，会被这里自动跳过
    if (entry.isDirectory()) {
      const nested = join(dir, entry.name, 'migration.sql');
      if (existsSync(nested)) entries.push({ version: entry.name, file: nested });
    }
  }

  return entries.sort((a, b) => a.version.localeCompare(b.version));
}

/** 迁移记录表：已应用的版本与校验和 */
const MIGRATION_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  checksum   TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);`;

/** 已应用的迁移（version → checksum） */
interface AppliedMigration {
  version: string;
  checksum: string;
}

/**
 * 应用目录下所有未执行的迁移。
 *
 * @param db 已打开的 SQLite 连接
 * @param dir 迁移 SQL 所在目录
 * @returns 本次实际应用的迁移版本列表（已是最新时为空数组）
 * @throws 已应用迁移的文件被改动（校验和不一致）时抛出 —— 这类漂移必须立刻暴露
 * @throws 任一迁移执行失败时抛出（该迁移已回滚，不会留下半应用状态）
 */
export function migrate(db: DatabaseSync, dir: string): string[] {
  db.exec(MIGRATION_TABLE);

  const applied = new Map<string, string>(
    db
      .prepare('SELECT version, checksum FROM schema_migrations')
      .all()
      .map((row) => {
        const record = row as unknown as AppliedMigration;
        return [record.version, record.checksum];
      }),
  );

  const migrations = collectMigrations(dir);

  const executed: string[] = [];

  for (const { version, file } of migrations) {
    const sql = readFileSync(file, 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');

    if (applied.has(version)) {
      if (applied.get(version) !== checksum) {
        throw new Error(
          `迁移 ${version} 的文件已被修改，但校验和不一致（期望 ${applied.get(version)}，实际 ${checksum}）。\n` +
            '已应用的迁移不可修改 —— 请新增一个迁移文件。',
        );
      }
      continue;
    }

    // 用显式事务包裹：迁移要么整体生效，要么完全不生效
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (?, ?, ?)',
      ).run(version, checksum, Date.now());
      db.exec('COMMIT');
      executed.push(version);
    } catch (error) {
      db.exec('ROLLBACK');
      // 保留原始错误作为 cause：迁移失败时最需要的就是底层报错（哪一行 SQL、为什么）
      throw new Error(`迁移 ${version} 执行失败：${(error as Error).message}`, { cause: error });
    }
  }

  return executed;
}

/**
 * 列出已应用的迁移版本。
 *
 * @param db 已打开的 SQLite 连接
 * @returns 版本号列表，按应用顺序
 */
export function listAppliedMigrations(db: DatabaseSync): string[] {
  db.exec(MIGRATION_TABLE);
  return db
    .prepare('SELECT version FROM schema_migrations ORDER BY version')
    .all()
    .map((row) => (row as unknown as { version: string }).version);
}
