import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildApp } from './app';
import { describeEnv, getEnv } from './config/env';
import { closeDatabase, openDatabase } from './db/client';
import { migrate } from './db/migrate';
import { startBackupScheduler, stopBackupScheduler } from './services/backup-scheduler';
import {
  startNotificationScheduler,
  stopNotificationScheduler,
} from './services/notification-scheduler';
import { reconcileStreaming } from './repositories/ai.repo';
import * as authService from './services/auth.service';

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

  /*
   * 收抬 AI 消息的「流式遗留态」。
   *
   * 进程被强杀时正在生成的那条消息会永远停在 streaming，界面上一直转圈。
   * 判据是「启动时刻的所有 streaming 消息」而不是「超过某个时长」——
   * 本进程此刻不可能正在生成（生成由请求发起），所以它们一定是遗留的。
   * 这比按时长猜测可靠得多。
   */
  const reconciled = reconcileStreaming(Date.now());
  if (reconciled > 0) {
    app.log.warn({ count: reconciled }, '已把上次异常退出遗留的生成标记为中断');
  }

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
      stopNotificationScheduler();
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

    /**
     * 首次使用没有账户：把「接下来该做什么」直接说在日志里。
     *
     * 不说的话表现是「打开页面是登录页，但密码怎么都不对」——
     * 用户没法从界面上知道库里其实一个账户都没有。
     */
    if (!authService.isInitialized()) {
      app.log.warn(
        `尚未初始化账户 —— 打开 http://${env.HOST}:${env.PORT} 按页面引导创建（或执行 pnpm init-user）`,
      );
    }

    // 备份调度放在监听成功之后：端口没起来时先不管备份，
    // 免得「启动失败」的排查现场里还混着一次打包 IO
    startBackupScheduler(app.log);
    startNotificationScheduler(app.log);
  } catch (error) {
    app.log.error({ err: error }, '服务启动失败');
    closeDatabase();
    process.exit(1);
  }
}

void main();
