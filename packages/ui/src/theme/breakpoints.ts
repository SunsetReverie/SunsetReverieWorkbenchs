import { BREAKPOINTS, BREAKPOINT_KEYS, type Breakpoint } from '@workbench/shared';

export { BREAKPOINTS, BREAKPOINT_KEYS, type Breakpoint };

/** 断点由大到小排列，用于「第一个匹配即当前档位」的判定 */
export const BREAKPOINT_DESC: readonly Breakpoint[] = ['xl', 'lg', 'md', 'sm', 'xs'];

/**
 * 根据视口宽度解析当前断点档位。
 *
 * ⚠️ 这是**纯函数**，便于单测；实际运行时判定请用 `useBreakpoint()`，
 * 它会监听变化并写入 `<html data-bp>`。
 *
 * @param width 视口宽度（px）
 * @returns 当前档位；小于 640px 一律为 `xs`
 */
export function resolveBreakpoint(width: number): Breakpoint {
  if (width >= BREAKPOINTS.xl) return 'xl';
  if (width >= BREAKPOINTS.lg) return 'lg';
  if (width >= BREAKPOINTS.md) return 'md';
  if (width >= BREAKPOINTS.sm) return 'sm';
  return 'xs';
}

/**
 * 判断该档位是否属于「触控优先」。
 *
 * 移动与平板都属于触控优先 —— **不要因为平板够宽就直接套桌面样式**，
 * 那会出现手指点不准的按钮。鼠标档才允许把目标降到 32~38px。
 *
 * @param bp 断点档位
 * @returns 是否需要满足 44×44px 的触控目标
 */
export function isTouchFirst(bp: Breakpoint): boolean {
  return bp === 'xs' || bp === 'sm' || bp === 'md';
}

/**
 * 判断该档位是否属于手机档（用于侧栏抽屉化等结构切换）。
 *
 * @param bp 断点档位
 * @returns 是否为 XS / SM
 */
export function isPhone(bp: Breakpoint): boolean {
  return bp === 'xs' || bp === 'sm';
}

/**
 * 判断该档位是否属于平板档。
 *
 * @param bp 断点档位
 * @returns 是否为 MD / LG
 */
export function isTablet(bp: Breakpoint): boolean {
  return bp === 'md' || bp === 'lg';
}
