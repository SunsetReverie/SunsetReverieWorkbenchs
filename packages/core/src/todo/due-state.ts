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
 * - 截止日早于今天（按本地日）→ 逾期 n 天；**同一天内不算逾期**；
 * - 落在本地当天 → 今天（截止只选到日期，不附时刻）；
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

  // 一律先按本地日对齐再比较：截止时间来自日期选择器、只选到「日期」，
  // 「9-17 截止」的自然语义是 9-17 全天有效 ——
  // 若按时刻比较（dueAt < now），上午添加「今天截止」的待办会立刻显示「已逾期 1 天」。
  const dayDiff = diffLocalDays(now, dueAt);

  if (dayDiff < 0) {
    const days = -dayDiff;
    return { kind: 'overdue', days, label: `已逾期 ${days} 天` };
  }

  if (dayDiff === 0) {
    // 时刻恰为 00:00 说明截止只选了日期（无时刻语义），「今天 00:00」没有信息量
    const hasTime = startOfLocalDay(dueAt) !== dueAt;
    return { kind: 'today', label: hasTime ? `今天 ${formatClock(dueAt)}` : '今天' };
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

/** 临近截止的窗口：剩余时间不超过 2 小时 */
export const DUE_SOON_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * 判断待办是否「临近截止」。
 *
 * ## 口径（仪表盘问候语「n 个临近截止」的唯一定义）
 *
 * - 只统计**未完成**的待办（done 不提示，与 `resolveDueState` 一致）；
 * - 截止必须**带时刻**：纯日期（本地 00:00）的截止语义是「当天全天有效」，
 *   不存在「还剩 1 小时」——「明天 00:00 截止」的任务不该在今晚 23:30
 *   被报成临近截止；
 * - 尚未过期：已过期的归「已逾期」口径，两个数字不重叠；
 * - 剩余时间 ≤ `DUE_SOON_WINDOW_MS`（2 小时，含边界）。
 *
 * @param dueAt 截止时间（Unix 毫秒），null 表示无截止
 * @param now 当前时间（Unix 毫秒）—— 显式传入以便测试，不要在里面读 Date.now()
 * @param status 待办状态；已完成时不提示
 * @returns 是否临近截止
 * @throws 当 dueAt 或 now 为非法数值时抛出 TypeError
 */
export function isDueSoon(
  dueAt: number | null,
  now: number,
  status: 'todo' | 'doing' | 'done' = 'todo',
): boolean {
  if (dueAt === null) return false;
  if (!Number.isFinite(dueAt) || !Number.isFinite(now)) {
    throw new TypeError('dueAt 与 now 必须是有效的时间戳');
  }
  if (status === 'done') return false;
  if (dueAt < now) return false;
  if (dueAt - now > DUE_SOON_WINDOW_MS) return false;

  // 纯日期截止（本地 00:00）=「当天全天有效」，没有「临近」的时刻语义
  return startOfLocalDay(dueAt) !== dueAt;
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
