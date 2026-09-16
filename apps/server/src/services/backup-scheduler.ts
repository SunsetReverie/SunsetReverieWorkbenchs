import type { FastifyBaseLogger } from 'fastify';
import { createBackup, isBackupRunning, lastBackupAt, pruneBySettings } from './backup.service';
import { shouldAutoBackup } from './backup-policy';
import { getSettings } from './settings.service';

/**
 * 自动备份调度。
 *
 * ## 为什么是「周期性检查」而不是「定时到点」
 *
 * 直觉做法是算出下一个触发时刻、`setTimeout` 到那一刻。但那要维护一份
 * 「下次该在何时执行」的状态，而这份状态在改设置、系统休眠唤醒、
 * 时钟调整之后都得重算 —— 漏算一处，备份就静默停了。
 *
 * 改成每半小时醒来判断一句「该备份了吗」：判断依据只有两个
 * （配置 + 上次备份时间），任何时刻重算都对。代价是最多晚半小时执行，
 * 对「每天一份」的备份毫无影响。
 *
 * ## 两条刻意的设计
 *
 * 1. **启动后延迟一段时间再首次检查**：启动瞬间要跑迁移、要服务首屏请求，
 *    此时再叠一个打包 IO 只会让首屏更慢。
 * 2. **判断依据来自「备份文件是否存在」，不是另存的运行时间戳**：
 *    见 `backup.service.ts` 的 `lastBackupAt`。
 */

/** 检查间隔：半小时。对「每天/每周一份」来说足够及时 */
const CHECK_INTERVAL_MS = 30 * 60 * 1000;

/** 启动后首次检查的延迟：给迁移与首屏让路 */
const STARTUP_DELAY_MS = 60 * 1000;

/** 调度器句柄 */
let checkTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;

/**
 * 执行一次检查：该备份就备份。
 *
 * @param log 日志器
 * @returns 本次是否执行了备份
 */
export async function runSchedulerTick(log: FastifyBaseLogger): Promise<boolean> {
  // 手动备份正在进行时直接跳过：与它抢 IO 没有意义，下一轮再判断
  if (isBackupRunning()) return false;

  const settings = getSettings();
  const enabled = settings['backup.autoEnabled'];
  const frequency = settings['backup.frequency'];

  const last = await lastBackupAt();
  const should = shouldAutoBackup({ enabled, frequency, lastBackupAt: last, now: Date.now() });

  if (!should) return false;

  try {
    const entry = await createBackup();
    const pruned = await pruneBySettings();

    log.info(
      { name: entry.name, bytes: entry.bytes, pruned: pruned.length, frequency },
      last === null ? '已完成首次自动备份' : '已完成自动备份',
    );
    return true;
  } catch (error) {
    // 备份失败绝不能让进程退出：这是一个后台任务，
    // 它挂了而服务还在跑，远好过因为磁盘临时不可写就整个服务崩掉
    log.error({ err: error }, '自动备份失败，将在下一轮重试');
    return false;
  }
}

/**
 * 启动调度器。
 *
 * 重复调用是安全的（第二次为空操作），这样不必关心谁先调用。
 *
 * @param log 日志器
 */
export function startBackupScheduler(log: FastifyBaseLogger): void {
  if (checkTimer !== null || startupTimer !== null) return;

  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runSchedulerTick(log);
  }, STARTUP_DELAY_MS);

  checkTimer = setInterval(() => void runSchedulerTick(log), CHECK_INTERVAL_MS);

  // 定时器不该拖住进程退出：关服务时它自己会被 stopBackupScheduler 清掉，
  // 但万一漏了，也不该让进程卡在这里不退出
  checkTimer.unref();
  startupTimer.unref();

  log.info(
    { checkEveryMinutes: CHECK_INTERVAL_MS / 60000, firstCheckInMinutes: STARTUP_DELAY_MS / 60000 },
    '自动备份调度已启动',
  );
}

/** 停止调度器（服务关闭时调用） */
export function stopBackupScheduler(): void {
  if (checkTimer !== null) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  if (startupTimer !== null) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
}
