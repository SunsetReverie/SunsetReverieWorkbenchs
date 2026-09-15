import { activeConfirm, nextId } from './queue';

/**
 * 确认框（命令式）。
 *
 * ⚠️ 命名刻意用 `confirmDialog` 而不是 `confirm`：
 * 后者与浏览器全局 `confirm()` 同名，任何 `import { confirm } from ...`
 * 都会静默遮蔽全局函数，之后想用原生 `confirm` 的人会得到完全不同的行为
 * （原生是同步返回 boolean，这里是 Promise）。
 * 这类「导入即遮蔽」的坑不报错，只能靠命名避开。
 */

/** 确认框选项 */
export interface ConfirmOptions {
  /** 标题 */
  title?: string;
  /** 描述（说明「为什么需要确认」与「会有什么后果」） */
  description?: string;
  /** 确认按钮文案，默认「确定」 */
  confirmText?: string;
  /** 取消按钮文案，默认「取消」 */
  cancelText?: string;
  /**
   * 危险操作。
   * 删除、清空、覆盖这类不可逆操作必须传 `true` —— 确认按钮会变成警示色，
   * 让用户在点下去之前多一次「这好像是破坏性操作」的判断机会。
   */
  danger?: boolean;
}

/**
 * 弹出确认框并等待用户选择。
 *
 * 同时只允许存在一个确认框：若已有未决的确认框，**先前那个会以 `false` 结束**
 * 再弹出新的。否则前一个 `await` 会永远挂着，
 * 调用方（往往是个 async 提交函数）就此卡死且没有报错。
 *
 * @param options 确认框选项，或直接传标题字符串
 * @returns 用户是否确认
 *
 * @example
 * if (await confirmDialog({ title: '删除这条笔记？', danger: true, confirmText: '删除' })) {
 *   await api.delete(`/notes/${id}`);
 * }
 */
export function confirmDialog(options: ConfirmOptions | string): Promise<boolean> {
  const normalized: ConfirmOptions = typeof options === 'string' ? { title: options } : options;

  // 结束前一个未决确认框，避免它的 Promise 永久挂起
  if (activeConfirm.value) {
    activeConfirm.value.resolve(false);
    activeConfirm.value = null;
  }

  return new Promise<boolean>((resolve) => {
    activeConfirm.value = {
      id: nextId(),
      title: normalized.title ?? '确认操作',
      description: normalized.description ?? '',
      confirmText: normalized.confirmText ?? '确定',
      cancelText: normalized.cancelText ?? '取消',
      danger: normalized.danger ?? false,
      resolve,
    };
  });
}

export { activeConfirm };
