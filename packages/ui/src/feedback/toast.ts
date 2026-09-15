import {
  MAX_VISIBLE_TOASTS,
  nextId,
  scheduleDismiss,
  toasts,
  type FeedbackType,
  type ToastItem,
} from './queue';

/**
 * 轻提示：单次、轻量、自动消失。
 *
 * **不要用 toast 承载「需要用户确认」或「出错后必须处理」的信息** ——
 * 它 2.6 秒后就不见了，用户很可能没看到。这类场景用 `confirmDialog` / `notification`。
 */

/** 默认停留时长 */
const DEFAULT_DURATION = 2600;

/** 已安排的定时器（id → 取消函数），手动消失时要能取消掉 */
const timers = new Map<number, () => void>();

/**
 * 入队一条轻提示（**队列的唯一写入入口**）。
 *
 * `message` 模块也走这里，因此数量上限与自动消失只有一份实现 ——
 * 若各自实现一遍，迟早会出现「toast 有上限、message 没有」这类不一致。
 *
 * @param item 提示内容（id 由内部生成）
 * @returns 该提示的 id
 */
export function enqueueToast(item: Omit<ToastItem, 'id'>): number {
  const id = nextId();
  toasts.push({ id, ...item });

  // 超出上限丢弃最早的：连续失败重试时可能瞬间推入十几条，铺满屏幕反而看不清
  while (toasts.length > MAX_VISIBLE_TOASTS) {
    const dropped = toasts.shift();
    if (dropped) {
      timers.get(dropped.id)?.();
      timers.delete(dropped.id);
    }
  }

  timers.set(
    id,
    scheduleDismiss(item.duration, () => dismissToast(id)),
  );
  return id;
}

/**
 * 入队一条普通轻提示。
 *
 * @param message 文案
 * @param type 类型（决定图标与颜色）
 * @param duration 停留时长（毫秒），`0` 表示常驻
 * @returns 该提示的 id
 */
function push(message: string, type: FeedbackType, duration = DEFAULT_DURATION): number {
  return enqueueToast({ message, type, duration });
}

/**
 * 关闭指定轻提示。
 *
 * @param id 提示 id
 */
export function dismissToast(id: number): void {
  timers.get(id)?.();
  timers.delete(id);

  const index = toasts.findIndex((item) => item.id === id);
  if (index >= 0) toasts.splice(index, 1);
}

/** 关闭全部轻提示 */
export function clearToasts(): void {
  for (const cancel of timers.values()) cancel();
  timers.clear();
  toasts.length = 0;
}

/**
 * 轻提示 API。
 *
 * 用法：
 * ```ts
 * toast.success('已保存');
 * const id = toast.loading('正在导出…');   // duration=0，需手动关闭
 * dismissToast(id);
 * ```
 */
export const toast = {
  /**
   * 信息提示。
   * @param message 文案
   * @param duration 停留时长（毫秒）
   * @returns 提示 id
   */
  info: (message: string, duration?: number): number => push(message, 'info', duration),

  /**
   * 成功提示。
   * @param message 文案
   * @param duration 停留时长（毫秒）
   * @returns 提示 id
   */
  success: (message: string, duration?: number): number => push(message, 'success', duration),

  /**
   * 警告提示。
   * @param message 文案
   * @param duration 停留时长（毫秒）
   * @returns 提示 id
   */
  warning: (message: string, duration?: number): number => push(message, 'warning', duration),

  /**
   * 错误提示。
   * 停留时间比其它类型更长 —— 出错信息用户需要更多时间读完。
   * @param message 文案
   * @param duration 停留时长（毫秒），默认 4000
   * @returns 提示 id
   */
  error: (message: string, duration = 4000): number => push(message, 'error', duration),

  /**
   * 加载中提示（默认常驻，需手动 `dismissToast`）。
   * @param message 文案
   * @returns 提示 id
   */
  loading: (message: string): number => push(message, 'loading', 0),

  /** 关闭指定提示 */
  dismiss: dismissToast,

  /** 关闭全部提示 */
  clear: clearToasts,
};
