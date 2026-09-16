import type { FastifyBaseLogger } from 'fastify';
import { scanNotifications } from './notification.service';

/**
 * 通知扫描调度。
 *
 * 与自动备份同样的「周期性检查」思路（见 `backup-scheduler.ts` 的说明）：
 * 每次醒来判断一句「现在该产生什么通知」，任何时刻重算都对，
 * 不需要维护「下次该在何时执行」的状态。
 *
 * ## 间隔取 5 分钟的原因
 *
 * 由设置里的「提前提醒」窗口决定：最小可选项是 **10 分钟**。
 * 扫描间隔必须明显小于它，否则一个 10 分钟后到期的任务可能
 * 一次都没被扫到就过期了。5 分钟意味着最坏情况下能命中两次窗口。
 *
 * 若日后把提前量调到 10 分钟以下，这个间隔也要一起调小 ——
 * 因此这里不做「自适应间隔」的花活，而是把关系写清楚。
 *
 * ## 重复扫描是安全的
 *
 * 靠的是 `notification.service.ts` 里的**幂等去重**（同类型 + 同关联 +
 * 同一本地日只产生一条），不是靠「扫描间隔刚好」。这一点是刻意的：
 * 依赖间隔的实现在应用重启、休眠唤醒后会立刻出问题。
 */

/** 扫描间隔：5 分钟（必须明显小于最小的提前提醒窗口 10 分钟） */
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

/** 启动后首次扫描的延迟：给迁移与首屏让路（与备份调度一致） */
const STARTUP_DELAY_MS = 30 * 1000;

/** 调度器句柄 */
let checkTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;

/**
 * 执行一次扫描。
 *
 * @param log 日志器
 * @returns 本次新产生的条数
 */
export function runNotificationTick(log: FastifyBaseLogger): { due: number; overdue: number } {
  try {
    const result = scanNotifications();

    // 只在确实产生了通知时打日志：每 5 分钟一条「本次产生了 0 条」
    // 会把有用的日志淹掉
    if (result.due > 0 || result.overdue > 0) {
      log.info({ ...result }, '已产生待办提醒');
    }

    return { due: result.due, overdue: result.overdue };
  } catch (error) {
    // 与备份调度同样的边界：后台任务失败不能让进程退出
    log.error({ err: error }, '通知扫描失败，将在下一轮重试');

    return { due: 0, overdue: 0 };
  }
}

/**
 * 启动调度器（重复调用是安全的）。
 *
 * @param log 日志器
 */
export function startNotificationScheduler(log: FastifyBaseLogger): void {
  if (checkTimer !== null || startupTimer !== null) return;

  startupTimer = setTimeout(() => {
    startupTimer = null;
    runNotificationTick(log);
  }, STARTUP_DELAY_MS);

  checkTimer = setInterval(() => runNotificationTick(log), CHECK_INTERVAL_MS);

  // 定时器不该拖住进程退出
  checkTimer.unref();
  startupTimer.unref();

  log.info({ checkEveryMinutes: CHECK_INTERVAL_MS / 60000 }, '通知扫描调度已启动');
}

/** 停止调度器（服务关闭时调用） */
export function stopNotificationScheduler(): void {
  if (checkTimer !== null) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  if (startupTimer !== null) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
}
