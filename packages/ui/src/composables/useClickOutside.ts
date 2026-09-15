import { onScopeDispose, watch, type Ref } from 'vue';

/** 需要关闭浮层的交互方式：点击外部、按下 Esc */
export interface ClickOutsideOptions {
  /** 是否启用（通常传浮层的 open ref，未打开时不监听） */
  enabled?: Ref<boolean>;
  /** 是否同时响应 Esc 键，默认 true */
  escape?: boolean;
  /** 关闭回调 */
  onClose: () => void;
}

/** 可接受的「内部区域」：单个元素，或元素数组 */
export type ClickOutsideTarget =
  Ref<HTMLElement | null | undefined> | Array<Ref<HTMLElement | null | undefined>>;

/**
 * 点击元素外部（或按下 Esc）时触发关闭。
 *
 * 用于 Popover / Dropdown / 配色选择器这类浮层 ——
 * 这是自研组件必须自己兜住的行为之一（第三方库会帮你做，自研要写）。
 *
 * **必须支持传入多个元素**：Popover 的触发按钮与浮层面板是兄弟节点
 * （面板还被 Teleport 移到了 body 下）。若只把面板当作「内部」，
 * 点触发按钮会被判成「外部点击」先关闭、再被按钮自身的事件打开，
 * 表现为闪烁或点不开。
 *
 * 实现细节：用 `pointerdown` 而不是 `click`。
 * 若用 click，用户按下鼠标在浮层内、松开在浮层外时会被误判为「外部点击」。
 *
 * @param target 内部区域的元素 ref（可传数组）
 * @param options 配置项
 *
 * @example
 * const triggerRef = ref<HTMLElement | null>(null);
 * const panelRef = ref<HTMLElement | null>(null);
 * useClickOutside([triggerRef, panelRef], { enabled: open, onClose: () => (open.value = false) });
 */
export function useClickOutside(target: ClickOutsideTarget, options: ClickOutsideOptions): void {
  const { enabled, escape = true, onClose } = options;

  /** 归一化后的元素 ref 列表 */
  const targets = Array.isArray(target) ? target : [target];

  /** 事件处理：判断点击是否落在全部内部区域之外 */
  const onPointerDown = (event: PointerEvent): void => {
    const path = event.composedPath();
    const inside = targets.some((ref) => {
      const el = ref.value;
      return el !== null && el !== undefined && path.includes(el);
    });
    if (inside) return;
    onClose();
  };

  /** 键盘处理：Esc 关闭 */
  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') onClose();
  };

  let attached = false;

  /** 挂载全局监听 */
  function attach(): void {
    if (attached) return;
    attached = true;
    document.addEventListener('pointerdown', onPointerDown, true);
    if (escape) document.addEventListener('keydown', onKeydown);
  }

  /** 卸载全局监听 */
  function detach(): void {
    if (!attached) return;
    attached = false;
    document.removeEventListener('pointerdown', onPointerDown, true);
    if (escape) document.removeEventListener('keydown', onKeydown);
  }

  if (enabled) {
    watch(enabled, (on) => (on ? attach() : detach()), { immediate: true });
  } else {
    attach();
  }

  onScopeDispose(detach);
}
