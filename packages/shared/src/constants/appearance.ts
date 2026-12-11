/**
 * 外观相关的常量与类型 —— 前后端与组件库的**唯一来源**。
 *
 * 放在 shared 而不是 ui：这些是纯数据（无 DOM 依赖），
 * 后端校验 settings 时也要用（例如 accent 必须是 9 套之一），
 * 放在 ui 里会让后端被迫依赖前端包。
 */

/** 主题模式（auto = 跟随系统） */
export const THEME_MODES = ['light', 'dark', 'auto'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

/**
 * 9 套配色方案的 key。
 * 对应 design/css/style.css 的 [data-accent] 规则，顺序即调色板的展示顺序。
 */
export const ACCENT_KEYS = [
  'aurora',
  'sunset',
  'mint',
  'ocean',
  'rose',
  'forest',
  'graphite',
  'indigo',
  'amber',
] as const;
export type AccentKey = (typeof ACCENT_KEYS)[number];

/** 全局玻璃浓度档位（off = 纯色降级，必须彻底移除 backdrop-filter） */
export const GLASS_LEVELS = ['light', 'standard', 'rich', 'off'] as const;
export type GlassLevel = (typeof GLASS_LEVELS)[number];

/** 元素自身的材质档位（不可由用户切换，由组件语义决定） */
export const MATERIAL_LEVELS = ['strong', 'standard', 'light'] as const;
export type MaterialLevel = (typeof MATERIAL_LEVELS)[number];

/**
 * 可切换的界面字体。
 *
 * - system：跟随系统默认字体（原行为）
 * - harmony：鸿蒙 Sans，中文与英文都完整覆盖
 * - google：Google Sans，**仅覆盖英文**，中文回退到鸿蒙 Sans
 * - cookie：乐米曲奇方块体，装饰字体
 */
export const FONT_KEYS = ['system', 'harmony', 'google', 'cookie'] as const;
export type FontKey = (typeof FONT_KEYS)[number];

/** 默认字体（保持升级前的行为不变） */
export const DEFAULT_FONT = 'system';

/**
 * 五档断点（min-width，单位 px）。
 * ⚠️ 必须与 packages/ui/styles/tokens.less 里的 @bp-* 保持一致。
 */
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
} as const;

export type Breakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export const BREAKPOINT_KEYS = ['xs', 'sm', 'md', 'lg', 'xl'] as const;

/** 默认外观（首次访问、localStorage 为空时使用） */
export const DEFAULT_APPEARANCE = {
  theme: 'auto',
  accent: 'aurora',
  glass: 'standard',
  font: DEFAULT_FONT,
} as const;

/**
 * 侧栏宽度可调范围与默认值（px）。
 *
 * contracts/settings.ts 的 zod 校验引用这里的值 ——
 * 范围改两处必错一处，单一来源是唯一安全的做法。
 */
export const SIDEBAR_WIDTH = { min: 180, max: 360, default: 236 } as const;

/** localStorage 键名（与 index.html 的首屏防闪烁内联脚本共享，改一处要两边同步） */
export const APPEARANCE_STORAGE_KEYS = {
  theme: 'wb-theme',
  accent: 'wb-accent',
  glass: 'wb-glass',
  font: 'wb-font',
} as const;

/** 配色方案的展示信息（是否渐变、是否显示极光光斑） */
export interface AccentDescriptor {
  /** 方案 key */
  key: AccentKey;
  /** 中文名，如「极光」 */
  label: string;
  /** 类型：渐变 / 纯色 / 素底 */
  kind: 'gradient' | 'solid' | 'plain';
  /** 是否显示极光光斑（素底三套为 false） */
  aurora: boolean;
}

/** 9 套配色的展示元数据（不含色值 —— 色值只存在于 theme-var.less） */
export const ACCENT_DESCRIPTORS: readonly AccentDescriptor[] = [
  { key: 'aurora', label: '极光 · 渐变', kind: 'gradient', aurora: true },
  { key: 'sunset', label: '晚霞 · 渐变', kind: 'gradient', aurora: true },
  { key: 'mint', label: '薄荷 · 渐变', kind: 'gradient', aurora: true },
  { key: 'ocean', label: '海洋 · 纯色', kind: 'solid', aurora: true },
  { key: 'rose', label: '玫红 · 纯色', kind: 'solid', aurora: true },
  { key: 'forest', label: '翡翠 · 纯色', kind: 'solid', aurora: true },
  { key: 'graphite', label: '石墨 · 素底', kind: 'plain', aurora: false },
  { key: 'indigo', label: '靛蓝 · 素底', kind: 'plain', aurora: false },
  { key: 'amber', label: '蜜橙 · 素底', kind: 'plain', aurora: false },
] as const;

/** 玻璃浓度档位的展示信息 */
export const GLASS_DESCRIPTORS: readonly { key: GlassLevel; label: string; desc: string }[] = [
  { key: 'light', label: '轻盈', desc: '模糊 15px 基准，省电与低端设备友好' },
  { key: 'standard', label: '标准', desc: '模糊 26px 基准，与设计稿默认一致' },
  { key: 'rich', label: '浓郁', desc: '模糊 36px 基准，氛围最强' },
  { key: 'off', label: '关闭', desc: '纯色降级，彻底移除模糊（无 GPU 加速时使用）' },
] as const;

/** 字体的展示信息（字体文件由 apps/web/public/fonts 提供） */
export const FONT_DESCRIPTORS: readonly {
  key: FontKey;
  label: string;
  desc: string;
}[] = [
  { key: 'system', label: '系统默认', desc: '跟随系统与浏览器默认字体，加载最快' },
  { key: 'harmony', label: '鸿蒙 Sans', desc: '中文与英文都完整覆盖，适合正文阅读' },
  { key: 'google', label: 'Google Sans', desc: '英文字体；中文自动回退到鸿蒙 Sans' },
  { key: 'cookie', label: '乐米曲奇方块体', desc: '装饰字体，适合短标题与个性化界面' },
] as const;
