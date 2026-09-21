import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { buildApp } from './app';
import { describeEnv, getEnv, type Env } from './config/env';
import { closeDatabase, databasePath, openDatabase } from './db/client';
import { migrate } from './db/migrate';
import { createBackup } from './services/backup.service';
import { startBackupScheduler, stopBackupScheduler } from './services/backup-scheduler';
import {
  startNotificationScheduler,
  stopNotificationScheduler,
} from './services/notification-scheduler';
import { reconcileStreaming } from './repositories/ai.repo';
import * as authService from './services/auth.service';

/**
 * Electron `utilityProcess` 的父进程消息通道。
 *
 * 只在作为「桌面端内置服务」启动时存在；普通的 `pnpm start` 下是 undefined。
 * 这里用结构化类型而不是引 electron 的类型：server 不该依赖 Electron。
 *
 * 桌面端现在改用 `child_process.fork` 拉起服务（Windows 上 utilityProcess 的回环
 * 端口会被应用容器静默隔离，见 desktop/src/main.ts 的说明），那条通道是
 * `process.send` —— 两种都由 `notifyParent` 兜底。
 */
const parentPort = (
  process as NodeJS.Process & {
    parentPort?: { postMessage: (message: unknown) => void };
  }
).parentPort;

/**
 * 把消息回传给父进程（桌面端内置服务形态）。
 *
 * 服务侧不该关心自己是被哪种方式拉起来的：两种通道存在哪个就用哪个。
 *
 * @param message 要回传的消息（当前只有 listening 一种）
 */
function notifyParent(message: unknown): void {
  if (parentPort) parentPort.postMessage(message);
  else process.send?.(message);
}

/**
 * 解析迁移目录。
 *
 * 优先读 `MIGRATIONS_DIR`：打包成 CJS 后 `import.meta.url` 是空的
 * （桌面端内置服务正是以打包产物运行），注入绝对路径比猜位置可靠。
 *
 * @returns 迁移文件所在目录的绝对路径
 */
function resolveMigrationsDir(): string {
  const injected = process.env.MIGRATIONS_DIR;
  if (injected !== undefined && injected !== '') return injected;

  try {
    return join(dirname(fileURLToPath(import.meta.url)), '../migrations');
  } catch {
    return join(process.cwd(), 'migrations');
  }
}

/**
 * 服务进程入口。
 *
 * 启动顺序刻意固定为：读 env → 建库 → 迁移 → 起服务。
 * 任何一步失败都直接退出，不留「服务已启动但数据库没准备好」的中间态。
 */
async function main(): Promise<void> {
  const env = getEnv();

  /*
   * 救援模式（桌面端「本机重置账户」）：只把库清回未初始化状态，然后退出。
   *
   * 刻意不并入正常启动流程：救援的唯一任务是重置数据，起 HTTP 服务
   * 只会与主进程的启动编排抢端口和数据目录这两个独占资源。
   */
  if (env.RESCUE_RESET) {
    await runRescueReset(env);
    return;
  }

  const db = openDatabase(env.DATA_DIR);
  const executed = migrate(db, resolveMigrationsDir());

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
     * 实际监听端口。
     *
     * `PORT=0`（桌面端内置服务）时由系统分配，因此要把真实端口回传给父进程 ——
     * 父窗口只能从这里知道该把页面指向哪里；去解析日志文本的做法，
     * 一改日志格式就断，属于把内部实现当接口用。
     */
    const address = app.server.address();
    const actualPort = typeof address === 'object' && address !== null ? address.port : env.PORT;
    notifyParent({ type: 'listening', port: actualPort });

    /**
     * 首次使用没有账户：把「接下来该做什么」直接说在日志里。
     *
     * 不说的话表现是「打开页面是登录页，但密码怎么都不对」——
     * 用户没法从界面上知道库里其实一个账户都没有。
     */
    if (!authService.isInitialized()) {
      app.log.warn(
        `尚未初始化账户 —— 打开 http://${env.HOST}:${actualPort} 按页面引导创建（或执行 pnpm init-user）`,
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

/**
 * 救援重置：备份 → 清空数据库 → 重建空库 → 退出。
 *
 * 几个刻意的选择：
 * - **先备份**（`VACUUM INTO`，落在数据目录的 backups/）：这是用户唯一的退路，
 *   而救援入口的文案已经讲明「会清空数据」，不做备份就是把这句话变成事实上的灾难；
 * - **删库重建而不是只删 users 行**：业务数据都挂在原用户 id 上，只删账户会让
 *   它们变成永远访问不到的孤儿行，白占空间又让后续排查困惑；
 * - 删除时必须带上 `-wal` / `-shm`：WAL 模式下只删主文件，残留的 WAL 会在
 *   下次打开时把「已删除」的页面重新挂回去。
 *
 * @param env 已校验的环境变量
 */
async function runRescueReset(env: Env): Promise<void> {
  const db = openDatabase(env.DATA_DIR);
  migrate(db, resolveMigrationsDir());

  console.log('[rescue] 正在备份当前数据…');
  const entry = await createBackup();
  console.log(`[rescue] 已备份：${entry.name}`);

  closeDatabase();

  const path = databasePath(env.DATA_DIR);
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${path}${suffix}`, { force: true });
  }

  // 立刻重建并迁移：确认「空库也能正常启动」，而不是把问题留给下一次启动
  const fresh = openDatabase(env.DATA_DIR);
  migrate(fresh, resolveMigrationsDir());
  closeDatabase();

  console.log('[rescue] 重置完成：账户与数据已清空，下次启动进入初始化流程');
  process.exit(0);
}

void main();
