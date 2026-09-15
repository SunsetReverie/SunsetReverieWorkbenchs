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
  schema: './src/db/schema.ts',
  // 迁移 SQL 与自研 runner 共用同一个目录（见 src/db/migrate.ts）
  out: './migrations',
  dbCredentials: {
    url: `${process.env.DATA_DIR ?? './data'}/app.db`,
  },
});
