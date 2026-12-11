import {
  MODULE_ENTRIES,
  type ModuleId,
  type NavEntryKey,
  type QuickEntryKey,
} from '@workbench/shared';
import { QUICK_ENTRY_TINTS, type IconName } from '@workbench/ui';

/**
 * 模块注册表（UI 叠加层）。
 *
 * 纯元数据来自 `@workbench/shared` 的 `MODULE_ENTRIES`；这里只补图标、
 * 快捷入口色值这类 UI 信息，再派生出侧栏 / 仪表盘 / 命令面板三处入口。
 * 用户偏好仍只存 key，不存这些展示字段。
 */

/** 图标 IO：图标名属于组件库，不能进 shared */
const MODULE_ICONS: Record<ModuleId, IconName> = {
  dashboard: 'dashboard',
  'dev-ui': 'palette',
  todos: 'todo',
  notes: 'note',
  favorites: 'star',
  bookmarks: 'star',
  files: 'folder',
  ai: 'ai',
  pomodoro: 'timer',
  mood: 'smile',
  schedule: 'calendar',
  almanac: 'moon',
  password: 'lock',
  tools: 'tools',
  stats: 'chart',
  notifications: 'bell',
  settings: 'settings',
  'quick-entries': 'grip',
};

/** 侧栏项（旧 nav.ts 的对外形状，保持不变） */
export interface NavEntry {
  key: NavEntryKey;
  label: string;
  icon: IconName;
  to?: string;
  badge?: string;
  badgeTone?: 'primary' | 'danger';
}

/** 侧栏全量定义：有 navKey 的模块才出现 */
export const NAV_SOURCE: readonly NavEntry[] = MODULE_ENTRIES.flatMap((entry) =>
  entry.navKey
    ? [
        {
          key: entry.navKey,
          label: entry.label,
          icon: MODULE_ICONS[entry.id],
          to: entry.to,
          badge: entry.navBadge,
          badgeTone: entry.navBadgeTone,
        },
      ]
    : [],
);

/** 仪表盘快捷入口项 */
export interface QuickEntry {
  key: QuickEntryKey;
  label: string;
  icon: IconName;
  /** 渐变配色下的图标底色 */
  tint: string;
  /** 纯色 / 素底配色下的扁平底色 */
  tintSolid: string;
  to?: string;
}

/** 快捷入口全量定义：有 quickKey 的模块才出现 */
export const QUICK_ENTRIES: readonly QuickEntry[] = MODULE_ENTRIES.flatMap((entry) => {
  if (!entry.quickKey) return [];
  const tint = QUICK_ENTRY_TINTS[entry.quickKey];
  return [
    {
      key: entry.quickKey,
      label: entry.quickLabel ?? entry.label,
      icon: MODULE_ICONS[entry.id],
      to: entry.quickTo ?? entry.to,
      tint: tint.gradient,
      tintSolid: tint.solid,
    },
  ];
});

/** 命令面板「跳转」项：纯数据，router.push 由面板自己组装 */
export interface PaletteJumpEntry {
  key: string;
  icon: IconName;
  title: string;
  subtitle: string;
  to: string;
}

/** 命令面板跳转项：与模块注册表同源，`palette: false` 的重复项不展示 */
export const PALETTE_JUMP_ENTRIES: readonly PaletteJumpEntry[] = MODULE_ENTRIES.filter(
  (entry) => entry.palette !== false,
).map((entry) => ({
  key: `jump-${entry.id}`,
  icon: MODULE_ICONS[entry.id],
  title: entry.label,
  subtitle: '页面',
  to: entry.to,
}));
