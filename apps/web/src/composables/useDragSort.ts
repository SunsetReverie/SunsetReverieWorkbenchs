import { computed, ref, type ComponentPublicInstance } from 'vue';
import { isReorderEffective, moveItem, toMoveTarget } from '@workbench/core';

/**
 * 拖拽排序。
 *
 * ## 为什么用 pointer 事件而不是 HTML5 拖放
 *
 * `draggable="true"` + `dragstart/dragover/drop` 看着更省事，但：
 * 1. **触屏基本不可用** —— 移动端浏览器对 HTML5 拖放的支持历来糟糕，
 *    而这个项目有专门的移动端布局稿；
 * 2. `dragover` 的默认行为在各浏览器里不一致，要额外处理才能拿到落点；
 * 3. 没法做「按住一会儿才开始拖」这类手势（移动端需要的）。
 *
 * pointer 事件在三端一致，代价是自己算落点。落点换算（那个差一位的坑）
 * 在 `core/todo/reorder.ts` 里，有单测。
 *
 * ## 整行拖拽与两个防误触
 *
 * 拖拽起点是**整行**而不是某个把手 —— 把手占地方，图标常驻还与内容抢注意力。
 * 代价是行上的交互元素也会被按到，因此：
 * 1. `ignoreSelector` 命中的元素上按下不启动拖拽（默认排除按钮、链接、表单控件）；
 * 2. 触屏**长按**才确认拖拽 —— 手指一落就拖的话，上下滑动列表这个更高频的
 *    手势就废了。长按期间移动超过容差视为滚动、放弃拖拽；确认之后拦下
 *    `touchmove`，页面不再跟着滚（边缘自动滚动不受影响，它是编程滚动）。
 *    也因此整行**不能**设 `touch-action: none` —— 那会让列表没法滚。
 *
 * ## 这个 composable 不碰数据
 *
 * 它只负责「指针在哪、插到第几位」，落位后把**新的 id 顺序**交给调用方。
 * 因此它不依赖任何 store，换一个列表（笔记、收藏、书签）可以直接复用。
 *
 * ## 拖拽不是唯一的操作方式
 *
 * 只用拖拽的话，键盘与读屏用户完全无法重排列表。
 * 因此同时提供 `move()`（`Alt + ↑/↓` 用），它走的是**同一条落位路径**——
 * 两条路各写一份提交逻辑的话，早晚只有一条被修。
 */

/** 距视口边缘多少像素开始自动滚动 */
const AUTO_SCROLL_EDGE_PX = 72;

/** 每次自动滚动的像素数 */
const AUTO_SCROLL_STEP_PX = 12;

/** 触屏按下多久后确认为拖拽（再短会和滚动抢手势，再长显得迟钝） */
const TOUCH_DELAY_MS = 260;

/** 触屏长按确认前，指针移动超过这个距离就当作滚动手势 */
const TOUCH_SLOP_PX = 10;

/** 整行拖拽时，按下这些元素不启动拖拽（它们有自己的职责） */
const DEFAULT_IGNORE_SELECTOR = 'button, a, input, select, textarea, label';

/** 选项 */
export interface DragSortOptions<T extends { id: string }> {
  /** 当前列表（必须与界面上显示的顺序一致） */
  items: () => readonly T[];
  /**
   * 按下匹配该选择器的元素时不启动拖拽。
   *
   * 整行都是拖拽起点后，行内的复选框、按钮、链接必须豁免，
   * 否则点一下复选框就变成了拖拽的开始。
   * 不传用默认值（按钮 / 链接 / 表单控件 / label）；行内有别的
   * 可点元素时在这里追加。
   */
  ignoreSelector?: string;
  /**
   * 落位回调。
   *
   * @param orderedIds 拖拽后的完整 id 顺序
   * @param from 源下标
   * @param to 目标下标（`moveItem` 语义）
   */
  onDrop: (orderedIds: string[], from: number, to: number) => void | Promise<void>;
}

/** 拖拽排序 */
export function useDragSort<T extends { id: string }>(options: DragSortOptions<T>) {
  /** 列表容器（用来查各行的位置） */
  const containerRef = ref<HTMLElement | null>(null);

  /** 正在拖的项 id；null 表示没有在拖 */
  const draggingId = ref<string | null>(null);

  /**
   * 落点：插到**原来那个数组**的第几位（0..length）。
   *
   * 用「原数组位次」而不是「拿掉源项之后的下标」，是因为画指示线时
   * 要按界面上**当前**的行顺序去找位置 —— 拖拽过程中界面并不重排，
   * 指示线只需要知道「插在第几行之前」。换算交给 `toMoveTarget`。
   */
  const insertionIndex = ref<number | null>(null);

  /** 是否正在拖拽 */
  const isDragging = computed(() => draggingId.value !== null);

  /**
   * 绑定列表容器（函数式 ref）。
   *
   * 用它而不是字符串 `ref="containerRef"`：字符串形式由编译器在运行时
   * 按名字查找，类型检查看不到，于是这里的 `containerRef` 会被判成
   * 「声明了没使用」；而 `:ref="containerRef"` 又会被类型系统
   * 当成一个值（`HTMLElement | null`）而不是 ref，同样不通过。
   *
   * @param element 模板传进来的元素
   */
  function setContainer(element: Element | ComponentPublicInstance | null): void {
    containerRef.value = element instanceof HTMLElement ? element : null;
  }

  /**
   * 判断某一行的上方是否要画落位指示线。
   *
   * @param index 行下标
   * @returns 是否显示
   */
  function showIndicatorBefore(index: number): boolean {
    if (insertionIndex.value === null || draggingId.value === null) return false;

    const from = options.items().findIndex((item) => item.id === draggingId.value);
    // 落在自己原来的位置上时不画线：那表示「没移动」
    if (toMoveTarget(insertionIndex.value, from) === from) return false;

    return insertionIndex.value === index;
  }

  /** 是否要在整个列表末尾画落位指示线 */
  const showIndicatorAtEnd = computed(() => {
    if (insertionIndex.value === null || draggingId.value === null) return false;

    const list = options.items();
    if (insertionIndex.value !== list.length) return false;

    const from = list.findIndex((item) => item.id === draggingId.value);

    return toMoveTarget(insertionIndex.value, from) !== from;
  });

  /**
   * 读各行的中线位置。
   *
   * 用 `getBoundingClientRect` 现读而不是缓存：拖拽过程中列表可能被
   * 自动滚动改变位置，缓存下来会让落点偏移。
   *
   * @returns 每行的 id 与中线 Y 坐标
   */
  function rowMidpoints(): Array<{ id: string; mid: number }> {
    const container = containerRef.value;
    if (!container) return [];

    return Array.from(container.querySelectorAll<HTMLElement>('[data-sort-row]')).map((element) => {
      const rect = element.getBoundingClientRect();

      return { id: element.dataset.sortId ?? '', mid: rect.top + rect.height / 2 };
    });
  }

  /**
   * 找到最近的、真正能滚动的祖先容器。
   *
   * 不能直接用 `window.scrollBy`：这个应用的滚动可能在某个内层容器上
   * （内容区 `.content`），那时窗口本身并不滚动，自动滚动会完全没反应。
   *
   * @returns 可滚动容器；没有则返回 null
   */
  function scrollableAncestor(): HTMLElement | null {
    let element = containerRef.value?.parentElement ?? null;

    while (element) {
      const style = getComputedStyle(element);
      if (/(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight) {
        return element;
      }
      element = element.parentElement;
    }

    return null;
  }

  /**
   * 指针靠近视口边缘时自动滚动。
   *
   * 没有它的话，把一项拖到列表底部之外（比视口长的列表）就做不到 ——
   * 必须松手、滚动、再拖一次，而那样落点又变了。
   *
   * @param clientY 指针的 Y 坐标
   */
  function autoScroll(clientY: number): void {
    const target = scrollableAncestor();
    if (!target) return;

    if (clientY < AUTO_SCROLL_EDGE_PX) target.scrollBy({ top: -AUTO_SCROLL_STEP_PX });
    else if (clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX) {
      target.scrollBy({ top: AUTO_SCROLL_STEP_PX });
    }
  }

  /** 指针移动：更新落点 */
  function onPointerMove(event: PointerEvent): void {
    autoScroll(event.clientY);

    const rows = rowMidpoints();
    if (rows.length === 0) return;

    // 第一个「中线在指针下方」的行，就是要插到它前面
    const index = rows.findIndex((row) => event.clientY < row.mid);
    insertionIndex.value = index === -1 ? rows.length : index;
  }

  /** 收尾：移除监听并清状态 */
  function cleanup(): void {
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', cancelDrag);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('touchmove', preventTouchMove);
    window.removeEventListener('contextmenu', preventDuringDrag);
    disarmTouchDrag();
    draggingId.value = null;
    insertionIndex.value = null;
  }

  /** 指针抬起：落位 */
  async function onPointerUp(): Promise<void> {
    const list = options.items();
    const from = draggingId.value ? list.findIndex((item) => item.id === draggingId.value) : -1;
    const insertAt = insertionIndex.value;

    cleanup();

    if (from === -1 || insertAt === null) return;

    await commit(from, toMoveTarget(insertAt, from));
  }

  /** 按 Esc 取消拖拽 */
  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;

    cleanup();
  }

  /** 取消拖拽（指针被系统抢走时也会走到这里） */
  function cancelDrag(): void {
    cleanup();
  }

  /**
   * 落位：算出新顺序并交给调用方。
   *
   * @param from 源下标
   * @param to 目标下标（`moveItem` 语义）
   */
  async function commit(from: number, to: number): Promise<void> {
    const list = options.items();

    // 拖起来看看又放回去是常见操作，这时不该发请求
    if (!isReorderEffective(from, to)) return;
    if (to < 0 || to >= list.length) return;

    const orderedIds = moveItem(list, from, to).map((item) => item.id);

    // 理论上不会相等（上面已经排除了），留着是为了「宁可少发一次请求」
    if (orderedIds.every((id, index) => id === list[index]?.id)) return;

    await options.onDrop(orderedIds, from, to);
  }

  /**
   * 开始拖拽（绑在**整行**的 `pointerdown` 上）。
   *
   * 鼠标 / 触控笔按下即拖；触屏先「待定」，长按成立才真正开始
   * （见文件头「整行拖拽与两个防误触」一节）。
   *
   * @param event 指针事件
   * @param id 待拖项 id
   */
  function startDrag(event: PointerEvent, id: string): void {
    // 只响应主指针：右键与多指手势不该触发拖拽
    if (event.button !== 0 || !event.isPrimary) return;

    // 交互元素上按下不启动拖拽：复选框、色点、链接各有自己的职责
    const ignoreSelector = options.ignoreSelector ?? DEFAULT_IGNORE_SELECTOR;
    if (event.target instanceof Element && event.target.closest(ignoreSelector)) return;

    // 触屏先挂长按计时器，落空则让位给滚动手势
    if (event.pointerType === 'touch') {
      armTouchDrag(event, id);
      return;
    }

    beginDrag(event, id);
  }

  /* ==================== 触屏长按 ==================== */

  /** 触屏「待定拖拽」：已按下，等长按计时器裁决 */
  let touchPending: { startX: number; startY: number; timer: number } | null = null;

  /**
   * 长按等待期间的指针移动：超过滑动容差就当作滚动，放弃拖拽。
   *
   * @param event 指针事件
   */
  function onTouchProbeMove(event: PointerEvent): void {
    if (!touchPending) return;

    const dx = event.clientX - touchPending.startX;
    const dy = event.clientY - touchPending.startY;
    if (Math.hypot(dx, dy) > TOUCH_SLOP_PX) disarmTouchDrag();
  }

  /** 摘掉长按等待期的探测监听 */
  function detachTouchProbes(): void {
    window.removeEventListener('pointermove', onTouchProbeMove);
    window.removeEventListener('pointerup', onTouchProbeUp);
    window.removeEventListener('pointercancel', onTouchProbeUp);
  }

  /** 取消待定的触屏拖拽（移动超容差 / 抬手 / 被系统打断） */
  function disarmTouchDrag(): void {
    if (!touchPending) return;

    window.clearTimeout(touchPending.timer);
    touchPending = null;
    detachTouchProbes();
  }

  /** 长按等待期间抬手：这是一次点按，不是拖拽 */
  function onTouchProbeUp(): void {
    disarmTouchDrag();
  }

  /**
   * 触屏入口：挂长按计时器，期间移动超容差或抬手都取消。
   *
   * @param event 指针按下事件
   * @param id 待拖项 id
   */
  function armTouchDrag(event: PointerEvent, id: string): void {
    disarmTouchDrag();

    touchPending = {
      startX: event.clientX,
      startY: event.clientY,
      timer: window.setTimeout(() => {
        // 到点仍按着且没怎么动 → 确认为拖拽；先摘掉探测监听再启动
        touchPending = null;
        detachTouchProbes();
        beginDrag(event, id);
      }, TOUCH_DELAY_MS),
    };

    window.addEventListener('pointermove', onTouchProbeMove);
    window.addEventListener('pointerup', onTouchProbeUp);
    window.addEventListener('pointercancel', onTouchProbeUp);
  }

  /* ==================== 拖拽进行中 ==================== */

  /** 拖拽期间拦下触屏滚动（确认拖拽前不拦，滚动照常） */
  function preventTouchMove(event: TouchEvent): void {
    event.preventDefault();
  }

  /** 拖拽期间拦下右键菜单（Android 触屏长按会触发） */
  function preventDuringDrag(event: Event): void {
    event.preventDefault();
  }

  /**
   * 真正进入拖拽：登记状态、挂全局监听。
   *
   * @param event 最初的指针按下事件
   * @param id 待拖项 id
   */
  function beginDrag(event: PointerEvent, id: string): void {
    // 阻止默认行为，否则会先选中文字，整行变蓝再开始拖
    event.preventDefault();

    draggingId.value = id;
    insertionIndex.value = options.items().findIndex((item) => item.id === id);

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', cancelDrag);
    window.addEventListener('keydown', onKeyDown);
    // 触屏：拦下 touchmove，否则页面一边拖一边滚（自动滚动不受影响，它是编程滚动）
    window.addEventListener('touchmove', preventTouchMove, { passive: false });
    window.addEventListener('contextmenu', preventDuringDrag);
  }

  /**
   * 用键盘移动一项（`Alt + ↑/↓`）。
   *
   * 与拖拽走**同一个** `commit`，因此落位语义、去重、请求参数完全一致。
   *
   * @param id 项 id
   * @param delta 位移（-1 上移，1 下移）
   */
  async function move(id: string, delta: number): Promise<void> {
    const list = options.items();
    const from = list.findIndex((item) => item.id === id);
    if (from === -1) return;

    const to = from + delta;
    // 到顶/到底就停下：夹到边界会让「一直按着上」产生一次无意义的请求
    if (to < 0 || to >= list.length) return;

    await commit(from, to);
  }

  return {
    setContainer,
    draggingId,
    isDragging,
    insertionIndex,
    showIndicatorBefore,
    showIndicatorAtEnd,
    startDrag,
    move,
  };
}
