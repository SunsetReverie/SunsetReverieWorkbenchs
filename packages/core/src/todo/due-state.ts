import { DAY_MS, diffLocalDays, formatClock, startOfLocalDay } from '../time';

/**
 * 待办的到期展示态。
 *
 * 这组判定必须放在 core（纯函数）而不是页面里：
 * 界面上的「已逾期 1 天」「⏰ 今天 14:00」是**业务规则**，
 * 逻辑写进组件会散落到多处，且无法单测。
 */
export type DueState =
  /** 无截止时间 */
  | { kind: 'none' }
  /** 已逾期（未完成且已过截止） */
  | { kind: 'overdue'; days: number; label: string }
  /** 今天到期 */
  | { kind: 'today'; label: string }
  /** 明天到期 */
  | { kind: 'tomorrow'; label: string }
  /** 更晚 */
  | { kind: 'later'; label: string };

/**
 * 判断待办的到期展示态。
 *
 * 规则（见 docs/数据库设计.md §2.3）：
 * - `done` 的待办不再提示到期；
 * - 截止时间早于当前 → 逾期；
 * - 落在本地当天 → 今天（附具体时刻）；
 * - 落在次日 → 明天；
 * - 其余显示月日。
 *
 * @param dueAt 截止时间（Unix 毫秒），null 表示无截止
 * @param now 当前时间（Unix 毫秒）—— 显式传入以便测试，不要在里面读 Date.now()
 * @param status 待办状态；已完成时不提示到期
 * @returns 展示态，含可直接渲染的 `label`
 * @throws 当 dueAt 为 NaN 等非法数值时抛出 TypeError
 */
export function resolveDueState(
  dueAt: number | null,
  now: number,
  status: 'todo' | 'doing' | 'done' = 'todo',
): DueState {
  if (dueAt === null) return { kind: 'none' };
  if (!Number.isFinite(dueAt) || !Number.isFinite(now)) {
    throw new TypeError('dueAt 与 now 必须是有效的时间戳');
  }
  if (status === 'done') return { kind: 'none' };

  // 逾期：按本地日算天数，避免「刚过 5 分钟」就显示成 1 天
  if (dueAt < now) {
    const days = Math.max(1, Math.abs(diffLocalDays(now, dueAt)));
    return { kind: 'overdue', days, label: `已逾期 ${days} 天` };
  }

  const dayDiff = diffLocalDays(now, dueAt);

  if (dayDiff === 0) {
    return { kind: 'today', label: `今天 ${formatClock(dueAt)}` };
  }
  if (dayDiff === 1) {
    return { kind: 'tomorrow', label: '明天' };
  }

  const date = new Date(dueAt);
  return {
    kind: 'later',
    label: `${date.getMonth() + 1}月${date.getDate()}日`,
  };
}

/**
 * 由「完成数 / 总数」算进度。
 *
 * 单独的计数版本是必要的：后端统计接口拿到的是 SQL 聚合结果（两个数字），
 * 前端列表页拿到的是数组。若两边各写一遍百分比公式，
 * 迟早会出现「侧栏 60%、仪表盘 58%」这种对不上的数字。
 * 因此 `summarizeProgress` 也复用本函数，全局只有这一份公式。
 *
 * @param done 已完成数
 * @param total 总数
 * @returns 进度（总数 0 时百分比为 0，避免除零与 NaN）
 */
export function progressFromCounts(
  done: number,
  total: number,
): { done: number; total: number; percent: number } {
  return {
    done,
    total,
    percent: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

/**
 * 统计待办的进度（用于仪表盘与待办页的进度环）。
 *
 * @param todos 待办列表（只需 status 字段）
 * @returns 完成数、总数与完成百分比
 */
export function summarizeProgress(todos: ReadonlyArray<{ status: string }>): {
  done: number;
  total: number;
  percent: number;
} {
  return progressFromCounts(todos.filter((item) => item.status === 'done').length, todos.length);
}

/**
 * 判断某个时间戳是否落在「今天」区间内。
 *
 * @param timestamp 待判断的时间戳（Unix 毫秒）
 * @param now 当前时间（Unix 毫秒）
 * @returns 是否同属一个本地日
 */
export function isDueToday(timestamp: number | null, now: number): boolean {
  if (timestamp === null) return false;
  return startOfLocalDay(timestamp) === startOfLocalDay(now);
}

/** 一天的毫秒数（再导出，方便调用方做区间计算而不用再 import 一次） */
export { DAY_MS };
