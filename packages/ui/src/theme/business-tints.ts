import type { QUICK_ENTRY_KEYS } from '@workbench/shared';

/**
 * 业务色板 descriptor。
 *
 * 色值只在 `styles/theme-var.less` 出现（stylelint 白名单），这里只拼 CSS 变量引用。
 * 仪表盘快捷入口、列表色块等模块共用这一处，新增模块时不再散落裸色值或渐变字符串。
 */

/** 一个色板的两种呈现：渐变主题用 gradient，纯色 / 素底主题用 solid */
export interface BusinessTint {
  /** 渐变主题的 CSS background */
  gradient: string;
  /** 纯色 / 素底主题的 CSS background */
  solid: string;
}

/** 快捷入口色板的 key 与契约同源；新增入口时 TS 会强制在这里补色 */
export type QuickEntryTintKey = (typeof QUICK_ENTRY_KEYS)[number];

function tint(fromVar: string, solidVar: string): BusinessTint {
  return {
    gradient: `linear-gradient(135deg, var(${fromVar}), var(${solidVar}))`,
    solid: `var(${solidVar})`,
  };
}

/** 快捷入口图标底色（key 与 `dashboard.quickEntries` 一致） */
export const QUICK_ENTRY_TINTS: Record<QuickEntryTintKey, BusinessTint> = {
  notes: tint('--wb-qi-purple-from', '--wb-qi-purple'),
  favorites: tint('--wb-qi-blue-from', '--wb-qi-blue'),
  files: tint('--wb-qi-teal-from', '--wb-qi-teal'),
  stats: tint('--wb-qi-orange-from', '--wb-qi-orange'),
  ai: tint('--wb-qi-pink-from', '--wb-qi-pink'),
  tools: tint('--wb-qi-green-from', '--wb-qi-green'),
  pomodoro: tint('--wb-qi-red-from', '--wb-qi-red'),
  mood: tint('--wb-qi-mood-from', '--wb-qi-mood'),
  schedule: tint('--wb-qi-schedule-from', '--wb-qi-schedule'),
  almanac: tint('--wb-qi-almanac-from', '--wb-qi-almanac'),
  password: tint('--wb-qi-password-from', '--wb-qi-password'),
};

/** 列表色块底色（按行序循环取色） */
export const TILE_TINTS = [
  'linear-gradient(135deg, var(--wb-tile-1-from), var(--wb-tile-1-to))',
  'linear-gradient(135deg, var(--wb-tile-2-from), var(--wb-tile-2-to))',
  'linear-gradient(135deg, var(--wb-tile-3-from), var(--wb-tile-3-to))',
  'linear-gradient(135deg, var(--wb-tile-4-from), var(--wb-tile-4-to))',
] as const;
