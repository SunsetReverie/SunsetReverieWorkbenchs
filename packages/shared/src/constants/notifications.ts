/**
 * 通知的类型、分组与文案。
 *
 * 放在 shared 而不是各自的实现里：**服务端的筛选参数、界面上的筛选页签、
 * 以及通知标题里用到分组名的地方**都要用同一份定义。
 * 分开写的话，加了新类型而漏改界面的症状是「这条通知在任何页签下都看不见」——
 * 它明明在库里，只是没人认领。
 */

/** 通知类型（与数据库 `notifications.type` 的取值一一对应） */
export const NOTIFICATION_TYPES = [
  'todo_due',
  'todo_overdue',
  'pomodoro_end',
  'backup',
  'system',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * 界面上的三个分组（设计稿的三个筛选页签）。
 *
 * 刻意与 `type` 分开：类型是**产生原因**（五种），分组是**给人看的归类**（三类）。
 * 合并成一个枚举的话，`todo_due` 与 `todo_overdue` 就得在筛选逻辑里
 * 各写一遍 `type === 'todo_due' || type === 'todo_overdue'`。
 */
export const NOTIFICATION_GROUPS = ['todo', 'pomodoro', 'system'] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];

/** 类型 → 分组 */
export const NOTIFICATION_GROUP_OF: Record<NotificationType, NotificationGroup> = {
  todo_due: 'todo',
  todo_overdue: 'todo',
  pomodoro_end: 'pomodoro',
  backup: 'system',
  system: 'system',
};

/** 分组中文名（页签与条目角标共用） */
export const NOTIFICATION_GROUP_LABELS: Record<NotificationGroup, string> = {
  todo: '待办',
  pomodoro: '番茄钟',
  system: '系统',
};

/** 单个条目的角标文案（比分组更具体：待办到期 / 待办逾期 都显示「待办」） */
export const NOTIFICATION_TYPE_LABELS: Record<NotificationType, string> = {
  todo_due: '待办',
  todo_overdue: '待办',
  pomodoro_end: '番茄钟',
  backup: '系统',
  system: '系统',
};

/** 通知可以关联的实体类型（点击通知跳转用） */
export const NOTIFICATION_RELATED_TYPES = ['todo', 'note', 'bookmark', 'file'] as const;
export type NotificationRelatedType = (typeof NOTIFICATION_RELATED_TYPES)[number];

/** 未读数的轮询间隔：设计稿建议 30s */
export const UNREAD_POLL_INTERVAL_MS = 30_000;
