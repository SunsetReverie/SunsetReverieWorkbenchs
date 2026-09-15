import { reactive, ref } from 'vue';

/**
 * 命令式反馈的**模块级队列**。
 *
 * 为什么放在模块级而不是 Pinia store：
 * `toast('已保存')` 这类调用可能发生在 store、路由守卫、axios 拦截器里 ——
 * 那些地方拿不到组件实例，也不该为了弹一条提示去 `useStore()`。
 * 模块级 reactive 数组在任何上下文都能写，宿主组件只负责渲染它。
 *
 * ⚠️ 代价是**不能有多个应用实例共用一个模块**（微前端场景）。
 * 本项目只有一个应用实例，因此可以接受。
 */

/** 反馈类型（决定图标与语义色） */
export type FeedbackType = 'info' | 'success' | 'warning' | 'error' | 'loading';

/** 通知上的操作按钮 */
export interface FeedbackAction {
  /** 按钮文案 */
  label: string;
  /** 是否为主按钮（强调色填充） */
  primary?: boolean;
  /** 点击回调；执行后通知会自动关闭 */
  handler: () => void;
}

/** 轻提示 */
export interface ToastItem {
  /** 唯一 id */
  id: number;
  /** 类型 */
  type: FeedbackType;
  /** 文案 */
  message: string;
  /**
   * 停留时长（毫秒）；`0` 表示不自动消失（配合 `loading` 使用，需手动 dismiss）。
   */
  duration: number;
  /**
   * 逻辑键。
   * 同一个 `key` 的提示会**覆盖**而不是叠加 —— 用于「重复触发的操作」
   * （如反复点保存），否则用户会看到同一句话堆成一列。
   */
  key?: string;
}

/** 通知（带标题、可选描述与操作按钮，停留更久） */
export interface NotificationItem {
  /** 唯一 id */
  id: number;
  /** 类型 */
  type: FeedbackType;
  /** 标题 */
  title: string;
  /** 描述 */
  description: string;
  /** 停留时长（毫秒），`0` 表示常驻 */
  duration: number;
  /** 屏幕四角位置 */
  position: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  /** 操作按钮 */
  actions: FeedbackAction[];
}

/** 确认框（同时只允许一个） */
export interface ConfirmItem {
  /** 唯一 id */
  id: number;
  /** 标题 */
  title: string;
  /** 描述 */
  description: string;
  /** 确认按钮文案 */
  confirmText: string;
  /** 取消按钮文案 */
  cancelText: string;
  /** 是否危险操作（确认按钮用警示色） */
  danger: boolean;
  /** 结果回调 */
  resolve: (value: boolean) => void;
}

/** 同屏最多显示的轻提示数量；超出时丢弃最早的，避免刷屏铺满屏幕 */
export const MAX_VISIBLE_TOASTS = 5;

/** 同屏最多显示的通知数量 */
export const MAX_VISIBLE_NOTIFICATIONS = 4;

/** 轻提示队列 */
export const toasts = reactive<ToastItem[]>([]);

/** 通知队列 */
export const notifications = reactive<NotificationItem[]>([]);

/** 当前确认框（null 表示没有） */
export const activeConfirm = ref<ConfirmItem | null>(null);

/** 自增 id 计数器 */
let sequence = 0;

/**
 * 生成下一个 id。
 *
 * @returns 递增的整数 id
 */
export function nextId(): number {
  sequence += 1;
  return sequence;
}

/**
 * 按时长安排自动消失。
 *
 * @param duration 停留时长（毫秒）；`0` 表示不自动消失
 * @param dismiss 到点执行的回调
 * @returns 取消函数（组件卸载或手动关闭时应调用，避免回调打到已移除的项上）
 */
export function scheduleDismiss(duration: number, dismiss: () => void): () => void {
  if (duration <= 0) return () => undefined;
  const timer = window.setTimeout(dismiss, duration);
  return () => window.clearTimeout(timer);
}
