import { toasts, type FeedbackType } from './queue';
import { clearToasts, dismissToast, enqueueToast } from './toast';

/**
 * 消息：**会被反复触发**的提示。
 *
 * 与 `toast` 的唯一实质差别是**支持逻辑键**：
 * 「保存失败」这句话在用户连点五次保存时应该原地更新，而不是堆成五条。
 * 因此凡是「绑定到某个操作、可能重复触发」的提示都用 `message.keyed()`，
 * 一次性的反馈则用 `toast`。
 */

/** 消息选项 */
export interface MessageOptions {
  /** 文案 */
  message: string;
  /** 类型 */
  type?: FeedbackType;
  /** 停留时长（毫秒）；`0` 表示常驻 */
  duration?: number;
}

/** 默认停留时长（比 toast 略长，因为它常被用于「操作结果」） */
const DEFAULT_DURATION = 3000;

/** 逻辑键 → 队列中对应提示的 id */
const keyToId = new Map<string, number>();

/**
 * 入队一条消息。
 *
 * @param options 消息选项
 * @param key 逻辑键；提供且已存在时**原地更新**
 * @returns 消息 id
 */
function push(options: MessageOptions, key?: string): number {
  const type = options.type ?? 'info';
  // loading 默认常驻，其余按默认时长消失
  const duration = options.duration ?? (type === 'loading' ? 0 : DEFAULT_DURATION);

  // 同键已存在 → 原地更新，并保留原 id（列表位置不跳动）
  if (key) {
    const existingId = keyToId.get(key);
    if (existingId !== undefined) {
      const existing = toasts.find((item) => item.id === existingId);
      if (existing) {
        existing.message = options.message;
        existing.type = type;
        existing.duration = duration;
        return existingId;
      }
      // 已被数量上限挤掉或手动关闭过，清掉陈旧映射后走新建
      keyToId.delete(key);
    }
  }

  const id = enqueueToast({ message: options.message, type, duration, key });
  if (key) keyToId.set(key, id);
  return id;
}

/**
 * 关闭指定消息。
 *
 * @param keyOrId 逻辑键或消息 id
 */
export function dismissMessage(keyOrId: string | number): void {
  if (typeof keyOrId === 'number') {
    dismissToast(keyOrId);
    return;
  }
  const id = keyToId.get(keyOrId);
  if (id !== undefined) {
    keyToId.delete(keyOrId);
    dismissToast(id);
  }
}

/** 清空全部消息（含键映射） */
export function clearMessages(): void {
  keyToId.clear();
  clearToasts();
}

/**
 * 消息 API。
 *
 * 签名统一为「键在最前」：`message.keyed(key, options)`。
 * 刻意不做「key 有时在第 2 个参数、有时在第 3 个」那种重载 ——
 * 那类不一致会让调用方每次都要翻源码确认。
 */
export const message = {
  /**
   * 显示一条消息（无键）。
   * @param options 消息选项
   * @returns 消息 id
   */
  show: (options: MessageOptions): number => push(options),

  /**
   * 显示一条带逻辑键的消息；同键原地更新而非叠加。
   * @param key 逻辑键
   * @param options 消息选项
   * @returns 消息 id
   */
  keyed: (key: string, options: MessageOptions): number => push(options, key),

  /**
   * 信息消息。
   * @param text 文案
   * @param key 可选逻辑键
   */
  info: (text: string, key?: string): number => push({ message: text, type: 'info' }, key),

  /**
   * 成功消息。
   * @param text 文案
   * @param key 可选逻辑键
   */
  success: (text: string, key?: string): number => push({ message: text, type: 'success' }, key),

  /**
   * 警告消息。
   * @param text 文案
   * @param key 可选逻辑键
   */
  warning: (text: string, key?: string): number => push({ message: text, type: 'warning' }, key),

  /**
   * 错误消息。
   * @param text 文案
   * @param key 可选逻辑键
   */
  error: (text: string, key?: string): number => push({ message: text, type: 'error' }, key),

  /**
   * 加载中消息（常驻，需 `dismiss`）。
   * @param text 文案
   * @param key 可选逻辑键
   */
  loading: (text: string, key?: string): number =>
    push({ message: text, type: 'loading', duration: 0 }, key),

  /** 关闭指定消息（键或 id） */
  dismiss: dismissMessage,

  /** 清空全部消息 */
  clear: clearMessages,
};
