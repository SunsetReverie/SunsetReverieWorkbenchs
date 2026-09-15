import { GLASS_DESCRIPTORS, type GlassLevel, type MaterialLevel } from '@workbench/shared';

export { GLASS_DESCRIPTORS, type GlassLevel, type MaterialLevel };

/**
 * 各组件角色**默认**使用的材质档位。
 *
 * 这是「材质档位」层的使用约定：它由元素自身语义决定，**不可由用户切换**；
 * 用户能切换的是「全局浓度」（data-glass），后者只缩放每档的基础模糊半径。
 * 两者不是一回事，详见 docs/设计系统与组件库.md §2.4。
 */
export const DEFAULT_MATERIAL_BY_ROLE = {
  /** 弹窗、登录卡、悬浮层 */
  overlay: 'strong',
  /** 卡片、侧栏、顶栏 */
  surface: 'standard',
  /** 输入框、标签、悬浮态 */
  control: 'light',
} as const satisfies Record<string, MaterialLevel>;

/**
 * 各档材质的基准模糊半径（px）。
 *
 * 与 design/css/style.css 及 tokens.less 的 @mat-blur-* 保持一致；
 * 实际生效的 blur = 基准 × 全局浓度系数（由 CSS 的 calc 完成）。
 */
export const MATERIAL_BASE_BLUR: Record<MaterialLevel, number> = {
  strong: 30,
  standard: 26,
  light: 15,
};

/** 全局浓度档位 → 模糊系数（与 theme-var.less 的 --wb-glass-scale 保持一致） */
export const GLASS_SCALE: Record<GlassLevel, number> = {
  light: 0.58,
  standard: 1,
  rich: 1.38,
  off: 0,
};

/**
 * 校验一个字符串是否为合法玻璃浓度档位。
 *
 * @param value 待校验的值（通常来自 localStorage）
 * @returns 合法则返回该档位，否则返回 null
 */
export function parseGlassLevel(value: unknown): GlassLevel | null {
  return typeof value === 'string' && value in GLASS_SCALE ? (value as GlassLevel) : null;
}
