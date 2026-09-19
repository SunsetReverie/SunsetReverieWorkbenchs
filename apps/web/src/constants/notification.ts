import type { Notification } from '@workbench/shared';
import type { IconName } from '@workbench/ui';

/** 关联实体 → 跳转路由（通知中心列表与顶栏预览菜单共用） */
export const NOTIFICATION_ROUTE_OF: Record<NonNullable<Notification['relatedType']>, string> = {
  todo: '/todos',
  note: '/notes',
  bookmark: '/bookmarks',
  file: '/files',
};

/** 徽章色调（待办=橙、番茄钟=粉、系统=绿，与设计稿 tag.c-* 一致） */
export type NotificationBadgeTone = 'todo' | 'pomo' | 'system';

/**
 * 通知类型 → 视觉映射（图标 / 渐变 / 徽章色）。
 *
 * 渐变色是设计稿的**语义色**（硬编码，不随 9 套配色联动）：
 * 设计稿里它们就是固定值 —— 「待办永远是蓝紫、逾期永远是橙」
 * 是跨页面一致的记忆锚点，跟着主题变色反而破坏识别。
 *
 * 通知中心列表与顶栏的悬停预览菜单共用同一份 ——
 * 同一条通知在两处的图标与颜色必须一致，否则看起来像两种东西。
 */
export const NOTIFICATION_TYPE_VISUAL: Record<
  Notification['type'],
  { icon: IconName; gradient: string; tone: NotificationBadgeTone }
> = {
  todo_due: { icon: 'clock', gradient: 'linear-gradient(135deg, #7b8cff, #5b6cff)', tone: 'todo' },
  todo_overdue: {
    icon: 'alert',
    gradient: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
    tone: 'todo',
  },
  pomodoro_end: {
    icon: 'timer',
    gradient: 'linear-gradient(135deg, #ff7a6b, #f4567a)',
    tone: 'pomo',
  },
  backup: {
    icon: 'download',
    gradient: 'linear-gradient(135deg, #2dd4bf, #0d9488)',
    tone: 'system',
  },
  system: { icon: 'info', gradient: 'linear-gradient(135deg, #b473ff, #8b5cf6)', tone: 'system' },
};
