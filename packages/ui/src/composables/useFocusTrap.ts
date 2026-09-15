import { nextTick, onScopeDispose, watch, type Ref } from 'vue';

/** 可获得焦点的元素选择器（与 WAI-ARIA 建议一致） */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * 焦点陷阱：把 Tab 键的循环限制在容器内部，并在关闭后把焦点归还给触发元素。
 *
 * 这是自研组件**必须自己兜住**的可访问性能力 —— 缺了它，
 * 弹窗打开后键盘用户会 Tab 到背后不可见的页面上，
 * 而这种缺陷**在视觉上完全看不出来**。
 *
 * @param container 容器元素的 ref
 * @param active 是否激活（通常传 `visible` 的 ref）
 *
 * @example
 * const dialogRef = ref<HTMLElement | null>(null);
 * useFocusTrap(dialogRef, visible);
 */
export function useFocusTrap(
  container: Ref<HTMLElement | null | undefined>,
  active: Ref<boolean>,
): void {
  /** 打开前的活动元素，用于关闭后归还焦点 */
  let previouslyFocused: HTMLElement | null = null;

  /** 取得容器内当前可聚焦的元素列表 */
  function getFocusable(): HTMLElement[] {
    const el = container.value;
    if (!el) return [];
    return Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (node) => node.offsetParent !== null || node === document.activeElement,
    );
  }

  /** Tab 键循环处理 */
  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const focusable = getFocusable();
    if (focusable.length === 0) {
      // 容器内没有可聚焦元素时，阻止焦点逃逸
      event.preventDefault();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const current = document.activeElement as HTMLElement | null;

    if (event.shiftKey && (current === first || !container.value?.contains(current))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && current === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /** 激活陷阱：记录来源元素、把焦点移入容器 */
  async function activate(): Promise<void> {
    previouslyFocused = document.activeElement as HTMLElement | null;
    await nextTick();
    const focusable = getFocusable();
    // 优先聚焦第一个可聚焦元素；没有则让容器本身接管焦点
    if (focusable.length > 0) {
      focusable[0]!.focus();
    } else {
      container.value?.setAttribute('tabindex', '-1');
      container.value?.focus();
    }
    document.addEventListener('keydown', onKeydown, true);
  }

  /** 解除陷阱：移除监听并把焦点归还 */
  function deactivate(): void {
    document.removeEventListener('keydown', onKeydown, true);
    if (previouslyFocused && document.contains(previouslyFocused)) {
      previouslyFocused.focus();
    }
    previouslyFocused = null;
  }

  watch(active, (on) => (on ? void activate() : deactivate()), { immediate: true });

  // 组件销毁时兜底解除，避免监听器残留
  onScopeDispose(() => document.removeEventListener('keydown', onKeydown, true));
}
