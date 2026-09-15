import { nextTick, onScopeDispose, ref, watch, type CSSProperties, type Ref } from 'vue';

/** 浮层相对触发元素的位置 */
export type Placement =
  'top' | 'top-start' | 'top-end' | 'bottom' | 'bottom-start' | 'bottom-end' | 'left' | 'right';

/** useFloatingPosition 的配置 */
export interface FloatingOptions {
  /** 期望位置 */
  placement: Ref<Placement>;
  /** 浮层与触发元素的间距（px） */
  offset?: number;
  /** 是否处于打开状态；关闭时不监听、不计算 */
  active: Ref<boolean>;
}

/**
 * 计算结果的 CSS 值。
 *
 * 继承 `CSSProperties` 而不是只声明三个字段：Vue 的 `:style` 绑定要求
 * 类型带有 `--${string}` 索引签名（供 CSS 变量用），
 * 只写字段的话无法赋给 `StyleValue`，会在模板上报类型错。
 */
export interface FloatingStyle extends CSSProperties {
  position: 'fixed';
  top: string;
  left: string;
}

/** 主方向与次方向的解析结果 */
interface ResolvedPlacement {
  /** 主轴：浮层在触发元素的哪一侧 */
  side: 'top' | 'bottom' | 'left' | 'right';
  /** 次轴对齐：居中 / 起始 / 结束 */
  align: 'center' | 'start' | 'end';
}

/**
 * 解析 placement 字符串。
 *
 * @param placement 位置标识
 * @returns 主轴与次轴
 */
function resolvePlacement(placement: Placement): ResolvedPlacement {
  const [side, align] = placement.split('-') as [
    'top' | 'bottom' | 'left' | 'right',
    'start' | 'end' | undefined,
  ];
  return { side, align: align ?? 'center' };
}

/**
 * 浮层定位（Tooltip / Popover / Dropdown 共用）。
 *
 * 为什么自己算而不是引 Floating UI：本项目的浮层只需要「贴边 + 溢出翻转」，
 * 不需要虚拟元素、自动更新边界、对齐偏移链这些能力；引一个 20KB 的依赖不划算。
 * 但**必须用 `position: fixed` + `getBoundingClientRect`**，
 * 否则在任意一层 `overflow: hidden` 容器（玻璃卡片很常见）里会被裁掉。
 *
 * 已处理的三件事：
 * 1. **溢出翻转**：主方向空间不足时翻到对面（如 bottom → top）；
 * 2. **视口夹紧**：次方向超出视口时贴边，避免浮层被切；
 * 3. **跟随更新**：滚动与窗口尺寸变化时重算（capture 阶段捕获所有滚动容器）。
 *
 * @param trigger 触发元素
 * @param floating 浮层元素
 * @param options 配置项
 * @returns 绑定到浮层的 style
 */
export function useFloatingPosition(
  trigger: Ref<HTMLElement | null | undefined>,
  floating: Ref<HTMLElement | null | undefined>,
  options: FloatingOptions,
): Ref<FloatingStyle> {
  const { placement, offset = 8, active } = options;

  const style = ref<FloatingStyle>({ position: 'fixed', top: '0px', left: '0px' });

  /** 视口边缘留白，避免浮层紧贴屏幕边 */
  const MARGIN = 8;

  /** 重新计算位置 */
  function update(): void {
    const triggerEl = trigger.value;
    const floatingEl = floating.value;
    if (!triggerEl || !floatingEl) return;

    const t = triggerEl.getBoundingClientRect();
    const f = floatingEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const { side: wantSide, align } = resolvePlacement(placement.value);
    let side = wantSide;

    // ---- 溢出翻转：主方向放不下且对面放得下时翻转 ----
    const space = {
      top: t.top,
      bottom: vh - t.bottom,
      left: t.left,
      right: vw - t.right,
    };
    const need = {
      top: f.height + offset,
      bottom: f.height + offset,
      left: f.width + offset,
      right: f.width + offset,
    };
    const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const;

    if (space[side] < need[side]) {
      const other = opposite[side];
      if (space[other] >= need[other]) side = other;
    }

    // ---- 主轴位置 ----
    // 声明时不初始化：下面两个分支都会赋值，给初值只会产生无用赋值
    let top: number;
    let left: number;
    if (side === 'top' || side === 'bottom') {
      top = side === 'bottom' ? t.bottom + offset : t.top - f.height - offset;
      if (align === 'start') left = t.left;
      else if (align === 'end') left = t.right - f.width;
      else left = t.left + (t.width - f.width) / 2;
    } else {
      left = side === 'right' ? t.right + offset : t.left - f.width - offset;
      if (align === 'start') top = t.top;
      else if (align === 'end') top = t.bottom - f.height;
      else top = t.top + (t.height - f.height) / 2;
    }

    // ---- 视口夹紧 ----
    left = Math.min(Math.max(left, MARGIN), Math.max(MARGIN, vw - f.width - MARGIN));
    top = Math.min(Math.max(top, MARGIN), Math.max(MARGIN, vh - f.height - MARGIN));

    style.value = { position: 'fixed', top: `${Math.round(top)}px`, left: `${Math.round(left)}px` };
  }

  /** 挂载全局监听 */
  function attach(): void {
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
  }

  /** 卸载全局监听 */
  function detach(): void {
    window.removeEventListener('scroll', update, true);
    window.removeEventListener('resize', update);
  }

  watch(active, async (on) => {
    if (on) {
      // 浮层必须先渲染出真实尺寸，否则算出来的位置是错的
      await nextTick();
      update();
      attach();
    } else {
      detach();
    }
  });

  // placement 变化时立即重算（用户切换位置偏好）
  watch(placement, () => {
    if (active.value) void nextTick(update);
  });

  onScopeDispose(detach);

  return style;
}
