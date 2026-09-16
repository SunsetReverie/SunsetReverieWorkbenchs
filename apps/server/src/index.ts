import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildApp } from './app';
import { describeEnv, getEnv } from './config/env';
import { closeDatabase, openDatabase } from './db/client';
import { migrate } from './db/migrate';
import { startBackupScheduler, stopBackupScheduler } from './services/backup-scheduler';

/**
 * 服务进程入口。
 *
 * 启动顺序刻意固定为：读 env → 建库 → 迁移 → 起服务。
 * 任何一步失败都直接退出，不留「服务已启动但数据库没准备好」的中间态。
 */
async function main(): Promise<void> {
  const env = getEnv();
  const here = dirname(fileURLToPath(import.meta.url));

  const db = openDatabase(env.DATA_DIR);
  const executed = migrate(db, join(here, '../migrations'));

  const app = buildApp(env);

  app.log.info({ env: describeEnv(env) }, '配置已加载');
  if (executed.length > 0) {
    app.log.info({ migrations: executed }, '已应用数据库迁移');
  }

  /**
   * 优雅退出：先停止接收新请求，再关闭数据库连接。
   * 顺序不能反 —— 先关库会让在途请求报错。
   */
  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, '正在关闭服务…');
    try {
      // 先停后台任务：让它不再发起新的打包，再关服务与数据库
      stopBackupScheduler();
      await app.close();
      closeDatabase();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, '关闭过程出错');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  try {
    // 只监听 127.0.0.1：绝不监听 0.0.0.0，否则同网段任何人都能访问全部数据
    await app.listen({ host: env.HOST, port: env.PORT });

    // 备份调度放在监听成功之后：端口没起来时先不管备份，
    // 免得「启动失败」的排查现场里还混着一次打包 IO
    startBackupScheduler(app.log);
  } catch (error) {
    app.log.error({ err: error }, '服务启动失败');
    closeDatabase();
    process.exit(1);
  }
}

void main();
