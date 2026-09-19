import { onBeforeUnmount, watch, type Ref } from 'vue';

/**
 * Markdown 代码块的「复制」行为（事件委托版）。
 *
 * ## 为什么是委托，而不是给按钮绑事件
 *
 * 复制按钮是 `renderMarkdown()` 产出的 HTML 字符串，经 `v-html` 插入 DOM ——
 * Vue 不会为 `v-html` 里的元素建立事件绑定，指令（`@click`）也无效。
 * 在容器元素上挂一个 click 监听做委托，是 `v-html` 场景的标准做法。
 *
 * ## 为什么用 watch 而不是 onMounted 挂监听
 *
 * 容器是**条件渲染**的：笔记页的 `.md-view` 在 `v-if` 分支里，还会随
 * 预览/编辑模式切换销毁重建 —— `onMounted` 时它经常还不存在
 * （或之后被换成新元素），listener 就挂空了，点击毫无反应。
 * `watch(container, …, { immediate: true })` 跟随引用变化挂/卸，
 * 元素每次出现都重新挂上。
 *
 * 用法：`useCodeCopy(containerRef)`，容器内所有 `[data-code-copy]` 按钮自动生效。
 *
 * @param container 包含 `v-html` 渲染结果的容器元素引用
 */
export function useCodeCopy(container: Ref<HTMLElement | null>): void {
  /** 「已复制」反馈的还原定时器（按钮级，WeakMap 挂按钮上） */
  const resetTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

  /**
   * 写剪贴板，带降级。
   *
   * Clipboard API 只在 secure context（https / localhost）可用；
   * 局域网 IP 访问、旧 WebView 里 `navigator.clipboard` 是 undefined
   * 或 writeText 被权限策略拒绝 —— 落到 `execCommand('copy')` 老办法。
   *
   * @param text 要复制的文本
   * @returns 是否成功
   */
  async function copyText(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* 权限被拒等：落到下面的降级路径 */
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  }

  async function onClick(event: MouseEvent): Promise<void> {
    const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-code-copy]');
    if (!button || !container.value?.contains(button)) return;

    /* 按钮和代码文本是兄弟结构（.md-code > button + pre > code），从 wrapper 取正文 */
    const code = button.parentElement?.querySelector('pre code');
    const text = code?.textContent ?? '';
    if (!text) return;

    const copied = await copyText(text);

    const previous = resetTimers.get(button);
    if (previous) clearTimeout(previous);

    button.classList.toggle('is-copied', copied);
    button.classList.toggle('is-failed', !copied);
    button.textContent = copied ? '已复制' : '复制失败';
    resetTimers.set(
      button,
      setTimeout(() => {
        button.classList.remove('is-copied', 'is-failed');
        button.textContent = '复制';
      }, 1600),
    );
  }

  /* 当前挂着 listener 的元素（卸载时要用它移除） */
  let bound: HTMLElement | null = null;

  const stopWatch = watch(
    container,
    (el) => {
      bound?.removeEventListener('click', onClick);
      el?.addEventListener('click', onClick);
      bound = el;
    },
    { immediate: true },
  );

  onBeforeUnmount(() => {
    stopWatch();
    bound?.removeEventListener('click', onClick);
  });
}
