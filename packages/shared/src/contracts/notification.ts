import { z } from 'zod';
import {
  NOTIFICATION_GROUPS,
  NOTIFICATION_RELATED_TYPES,
  NOTIFICATION_TYPES,
} from '../constants/notifications';
import { PaginationQuery } from './common';

/** 通知实体 */
export const Notification = z.object({
  id: z.string(),
  /** todo_due | todo_overdue | pomodoro_end | backup | system */
  type: z.enum(NOTIFICATION_TYPES),
  title: z.string(),
  body: z.string().nullable(),
  isRead: z.boolean(),
  /** 可跳转的实体；为空表示这条通知点了没地方去 */
  relatedType: z.enum(NOTIFICATION_RELATED_TYPES).nullable(),
  relatedId: z.string().nullable(),
  createdAt: z.number().int(),
  readAt: z.number().int().nullable(),
});
export type Notification = z.infer<typeof Notification>;

/**
 * 列表查询参数。
 *
 * `type` 与 `group` 都能传，且**同时传时取交集**（`group` 不覆盖 `type`）。
 * 这样界面上的「待办」页签可以再叠一个「只看即将到期」的细分筛选，
 * 而不需要为每个组合各加一个页签。
 */
export const NotificationListQuery = PaginationQuery.extend({
  type: z.enum(NOTIFICATION_TYPES).optional(),
  group: z.enum(NOTIFICATION_GROUPS).optional(),
  /** 只看未读 / 只看已读；不传表示全部 */
  isRead: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;

/**
 * 新建通知的参数。
 *
 * 只有 `pomodoro_end` 会由**前端**调用（计时在前端，服务端只记账）。
 * 其余类型都由服务端自己产生，因此这个入口对 type 不做白名单限制 ——
 * 但也不信任它：标题与正文会被原样存下并展示，长度必须卡住。
 */
export const CreateNotificationInput = z.object({
  type: z.enum(NOTIFICATION_TYPES),
  title: z.string().min(1).max(200),
  body: z.string().max(1000).nullable().optional(),
  relatedType: z.enum(NOTIFICATION_RELATED_TYPES).nullable().optional(),
  relatedId: z.string().max(64).nullable().optional(),
});
export type CreateNotificationInput = z.infer<typeof CreateNotificationInput>;

/** 未读概览（右侧卡片） */
export const NotificationSummary = z.object({
  /** 全部通知数 */
  total: z.number().int().nonnegative(),
  /** 未读数 */
  unread: z.number().int().nonnegative(),
  /** 近 N 天的条数（设计稿写「近 7 天 · 共 8 条」） */
  recentTotal: z.number().int().nonnegative(),
  /**
   * 按分组统计（只含有内容的分组，顺序固定）。
   *
   * `total` 供筛选页签显示条数，`unread` 供概览卡显示未读 ——
   * 两者都需要（见 `packages/core/src/notification/group.ts` 的说明）。
   */
  groups: z.array(
    z.object({
      group: z.enum(NOTIFICATION_GROUPS),
      total: z.number().int().nonnegative(),
      unread: z.number().int().nonnegative(),
    }),
  ),
});
export type NotificationSummary = z.infer<typeof NotificationSummary>;

/** 未读数（顶栏红点轮询） */
export const NotificationUnreadCount = z.object({
  unread: z.number().int().nonnegative(),
});
export type NotificationUnreadCount = z.infer<typeof NotificationUnreadCount>;

/** 批量操作的结果（已读数 / 删除数） */
export const NotificationAffected = z.object({
  affected: z.number().int().nonnegative(),
});
export type NotificationAffected = z.infer<typeof NotificationAffected>;
