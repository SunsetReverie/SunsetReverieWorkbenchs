import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getEnv } from '../config/env';
import { closeDatabase, openDatabase } from './client';
import { listAppliedMigrations, migrate } from './migrate';

/**
 * 迁移 CLI（`pnpm db:migrate`）。
 *
 * 与 `index.ts` 启动时的行为一致，区别是这里会打印结果后退出，
 * 适合手动执行或写进部署脚本。
 */
function main(): void {
  const env = getEnv();
  const here = dirname(fileURLToPath(import.meta.url));
  const migrationsDir = join(here, '../../migrations');

  const db = openDatabase(env.DATA_DIR);

  try {
    const executed = migrate(db, migrationsDir);
    if (executed.length === 0) {
      console.log('数据库已是最新，无需迁移。');
    } else {
      console.log(`已应用 ${executed.length} 个迁移：\n  ${executed.join('\n  ')}`);
    }
    console.log(`当前迁移状态：${listAppliedMigrations(db).join(', ') || '(空)'}`);
  } finally {
    closeDatabase();
  }
}

main();
