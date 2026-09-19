import type { NAV_ENTRY_KEYS } from '@workbench/shared';
import type { IconName } from '@workbench/ui';

/** 侧栏导航项的 key（从契约常量派生，与设置项 `sidebar.navs` 同源） */
export type NavEntryKey = (typeof NAV_ENTRY_KEYS)[number];

/** 侧栏导航项（UI 定义） */
export interface NavEntry {
  key: NavEntryKey;
  label: string;
  icon: IconName;
  /** 路由路径；为空表示模块尚未实现（禁用 + 「规划中」角标） */
  to?: string;
  /** 静态角标文字（如 AI 助手的「New」）；待办的动态数字在消费端单独覆盖 */
  badge?: string;
  badgeTone?: 'primary' | 'danger';
}

/**
 * 侧栏导航的全量定义（界面侧）。
 *
 * 这是「有哪些菜单」的唯一出处；用户「显示哪些」存在设置项
 * `sidebar.navs` 里（只存 key 数组，见契约）。之所以拆成两处：
 * 图标、文案、路由是 UI 定义，改动不该触发数据迁移 ——
 * 与仪表盘快捷入口（QUICK_ENTRIES / dashboard.quickEntries）同一套分工。
 *
 * `to` 为空的模块尚未实现 —— 界面上表现为禁用 + 「规划中」角标，
 * 而不是可点但跳进白屏。这类「先占位但诚实标注」的处理，
 * 比让用户自己发现「点了没反应」体验好得多。
 */
export const NAV_SOURCE: NavEntry[] = [
  { key: 'dashboard', label: '仪表盘', icon: 'dashboard', to: '/dashboard' },
  { key: 'dev-ui', label: '组件预览', icon: 'palette', to: '/dev/ui' },
  { key: 'todos', label: '待办事项', icon: 'todo', to: '/todos' },
  { key: 'notes', label: '笔记文档', icon: 'note', to: '/notes' },
  { key: 'bookmarks', label: '收藏夹', icon: 'star', to: '/bookmarks' },
  { key: 'files', label: '文件管理', icon: 'folder', to: '/files' },
  { key: 'ai', label: 'AI 助手', icon: 'ai', to: '/ai', badge: 'New', badgeTone: 'primary' },
  { key: 'pomodoro', label: '番茄钟', icon: 'timer', to: '/pomodoro' },
  { key: 'tools', label: '工具箱', icon: 'tools', to: '/tools' },
  { key: 'stats', label: '数据看板', icon: 'chart', to: '/stats' },
  { key: 'notifications', label: '通知中心', icon: 'bell', to: '/notifications' },
  { key: 'settings', label: '设置', icon: 'settings', to: '/settings' },
];
