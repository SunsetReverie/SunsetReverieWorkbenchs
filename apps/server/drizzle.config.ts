import { defineConfig } from 'drizzle-kit';

/*
 * drizzle-kit 只负责「生成迁移 SQL」，不负责执行 —— 执行由我们自己的 migrate runner 完成
 * （见 src/db/migrate.ts，理由见 docs/数据库设计.md §5）。
 *
 * 注意：这里刻意不用 env() 助手 —— 它在变量缺失时直接抛错，
 * 会让「并不需要数据库」的 generate 在没配 .env 的环境里也失败。
 */
export default defineConfig({
  dialect: 'sqlite',
  /**
   * 允许用环境变量临时替换 schema 文件。
   *
   * 唯一用途是**建立基线快照**：`0001_init.sql` 是手写的，drizzle 手里
   * 没有「上一次生成时的结构」，第一次 generate 会把整库再吐一遍。
   * 建基线时用 `DRIZZLE_SCHEMA=./src/db/__baseline.ts pnpm db:generate`，
   * 日常生成不需要设置它。
   *
   * 之所以走环境变量而不是 CLI `--schema`：CLI 一旦传参就**完全绕过本文件**，
   * 连带丢掉下面的 `migrations.prefix`，于是又变回「时间戳目录」命名，
   * 我们的 runner 会静默扫不到。
   */
  schema: process.env.DRIZZLE_SCHEMA ?? './src/db/schema.ts',
  // 迁移 SQL 与自研 runner 共用同一个目录（见 src/db/migrate.ts）
  out: './migrations',
  dbCredentials: {
    url: `${process.env.DATA_DIR ?? './data'}/app.db`,
  },
});
