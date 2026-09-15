import {
  MAX_VISIBLE_NOTIFICATIONS,
  nextId,
  notifications,
  scheduleDismiss,
  type FeedbackAction,
  type FeedbackType,
} from './queue';

/**
 * 通知：带标题、可选描述与操作按钮，停留久、可累积。
 *
 * 与 toast 的分工：
 * - **toast** 管「刚刚发生了什么」（已保存、已复制）；
 * - **notification** 管「你需要知道，并且可能需要做点什么」
 *   （备份即将失败、3 个待办已逾期、AI 长任务已完成）。
 *
 * 后者常带操作按钮，因此不能 2 秒就消失。
 */

/** 通知位置 */
export type NotificationPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';

/** 通知选项 */
export interface NotificationOptions {
  /** 标题（必填 —— 通知区域较宽，没有标题会显得没有重点） */
  title: string;
  /** 描述 */
  description?: string;
  /** 类型 */
  type?: FeedbackType;
  /**
   * 停留时长（毫秒）。`0` 表示常驻，需用户手动关闭 ——
   * **带操作按钮的通知应当用 `0`**，否则用户还没读完就消失了。
   */
  duration?: number;
  /** 屏幕位置，默认右上 */
  position?: NotificationPosition;
  /** 操作按钮 */
  actions?: FeedbackAction[];
}

/** 默认停留时长 */
const DEFAULT_DURATION = 5000;

/** 已安排的定时器（id → 取消函数） */
const timers = new Map<number, () => void>();

/**
 * 关闭指定通知。
 *
 * @param id 通知 id
 */
export function dismissNotification(id: number): void {
  timers.get(id)?.();
  timers.delete(id);

  const index = notifications.findIndex((item) => item.id === id);
  if (index >= 0) notifications.splice(index, 1);
}

/** 关闭全部通知 */
export function clearNotifications(): void {
  for (const cancel of timers.values()) cancel();
  timers.clear();
  notifications.length = 0;
}

/**
 * 显示一条通知。
 *
 * @param options 通知选项
 * @returns 通知 id
 */
function show(options: NotificationOptions): number {
  const id = nextId();
  // 带操作按钮时默认常驻：用户可能需要点按钮，自动消失等于把操作入口抽走
  const hasActions = (options.actions?.length ?? 0) > 0;
  const duration = options.duration ?? (hasActions ? 0 : DEFAULT_DURATION);

  notifications.push({
    id,
    type: options.type ?? 'info',
    title: options.title,
    description: options.description ?? '',
    duration,
    position: options.position ?? 'top-right',
    actions: options.actions ?? [],
  });

  while (notifications.length > MAX_VISIBLE_NOTIFICATIONS) {
    const dropped = notifications.shift();
    if (dropped) {
      timers.get(dropped.id)?.();
      timers.delete(dropped.id);
    }
  }

  timers.set(
    id,
    scheduleDismiss(duration, () => dismissNotification(id)),
  );
  return id;
}

/**
 * 通知 API。
 *
 * 用法：
 * ```ts
 * notification.success({ title: '备份完成', description: '已保存 3 个文件' });
 * notification.warning({
 *   title: '有 3 个待办已逾期',
 *   duration: 0,
 *   actions: [{ label: '去看看', primary: true, handler: () => router.push('/todos') }],
 * });
 * ```
 */
export const notification = {
  /** 通用入口 */
  show,

  /**
   * 信息通知。
   * @param options 通知选项（type 会被覆盖）
   */
  info: (options: Omit<NotificationOptions, 'type'>): number => show({ ...options, type: 'info' }),

  /**
   * 成功通知。
   * @param options 通知选项（type 会被覆盖）
   */
  success: (options: Omit<NotificationOptions, 'type'>): number =>
    show({ ...options, type: 'success' }),

  /**
   * 警告通知。
   * @param options 通知选项（type 会被覆盖）
   */
  warning: (options: Omit<NotificationOptions, 'type'>): number =>
    show({ ...options, type: 'warning' }),

  /**
   * 错误通知。
   * @param options 通知选项（type 会被覆盖）
   */
  error: (options: Omit<NotificationOptions, 'type'>): number =>
    show({ ...options, type: 'error' }),

  /** 关闭指定通知 */
  dismiss: dismissNotification,

  /** 关闭全部通知 */
  clear: clearNotifications,
};
