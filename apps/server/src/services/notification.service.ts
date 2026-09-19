import {
  DAY_MS,
  buildNotificationOverview,
  formatClock,
  notificationTypesOfGroup,
  startOfLocalDay,
  toLocalDateKey,
  type NotificationOverview,
} from '@workbench/core';
import type {
  CreateNotificationInput,
  Notification,
  NotificationGroup,
  NotificationListQuery,
  NotificationRelatedType,
  NotificationType,
  Paginated,
} from '@workbench/shared';
import { AppError } from '../lib/errors';
import { ERROR_CODES } from '@workbench/shared';
import { ulid } from '../lib/ulid';
import * as notificationRepo from '../repositories/notification.repo';
import * as todoRepo from '../repositories/todo.repo';
import { getSetting } from './settings.service';

/**
 * 通知中心。
 *
 * ## 通知的三种来源，职责分得很清
 *
 * - **服务端定时扫描**：`todo_due`（即将到期）、`todo_overdue`（逾期汇总）
 * - **前端调用接口**：`pomodoro_end` —— 计时在前端，服务端只记账
 * - **服务端动作后写入**：`backup` / `system`（备份完成、迁移、恢复、清空）
 *
 * ## ★ 幂等去重（没有它，定时任务每跑一次就多一条）
 *
 * 规则：同一 `type` + 同一 `related_id` + **同一本地自然日**内只产生一条。
 *
 * 这是本文件里最要紧的一条约束。扫描每 5 分钟跑一次，而窗口
 * （「30 分钟内到期」）会连续命中同一个任务好几个扫描周期 ——
 * 不去重的话，一个 10 分钟后到期的任务会被提醒 2~3 次。
 *
 * ⚠️ 本地日必须**在服务层算好时间窗口**再传给仓储：SQLite 的 `date()`
 * 按 UTC 切分，晚上 8 点之后会产生第二天的日期，
 * 于是「同一天只提醒一次」在晚间会变成「每隔几分钟提醒一次」。
 */

/** 逾期汇总的最早生成时刻（本地时）。早于此不生成，避免半夜弹通知 */
const DIGEST_HOUR = 8;

/** 逾期汇总正文里最多列出的任务数（再多就只是刷屏） */
const DIGEST_MAX_ITEMS = 3;

/**
 * 计算「本地自然日」的时间窗口。
 *
 * @param now 当前时间
 * @returns 起点（含）与终点（不含）
 */
function localDayWindow(now: number): { from: number; to: number } {
  const from = startOfLocalDay(now);

  return { from, to: from + DAY_MS };
}

/**
 * 判断今天是否已经产生过同类通知。
 *
 * @param type 通知类型
 * @param relatedId 关联实体；`null` 表示不关联（如逾期汇总）
 * @param now 当前时间
 * @returns 是否已存在
 */
function alreadyNotifiedToday(
  type: NotificationType,
  relatedId: string | null,
  now: number,
): boolean {
  const { from, to } = localDayWindow(now);

  return notificationRepo.countOnDay(type, relatedId, from, to) > 0;
}

/**
 * 行 → DTO。
 *
 * @param row 数据库行
 * @returns 接口返回的对象
 */
function toDto(row: notificationRepo.NotificationRow): Notification {
  return {
    id: row.id,
    type: row.type as NotificationType,
    title: row.title,
    body: row.body,
    isRead: row.isRead,
    relatedType: (row.relatedType as NotificationRelatedType | null) ?? null,
    relatedId: row.relatedId,
    createdAt: row.createdAt,
    readAt: row.readAt,
  };
}

/**
 * 写入一条通知（内部通用）。
 *
 * @param input 内容
 * @param now 当前时间
 * @returns 写入的通知
 */
function insertNotification(input: CreateNotificationInput, now: number): Notification {
  // 先构造 DTO 再映射到写入载荷：这样做是为了让「返回给界面的对象」
  // 与「写进库的内容」逐字段对应，而不是靠一次 `...spread` 加几处兜底 ——
  // spread 的写法在字段带默认值时会静默丢掉字段（类型上就报错过一次）
  const notification: Notification = {
    id: ulid(),
    type: input.type,
    title: input.title,
    body: input.body ?? null,
    isRead: false,
    relatedType: input.relatedType ?? null,
    relatedId: input.relatedId ?? null,
    createdAt: now,
    readAt: null,
  };

  notificationRepo.insert({
    id: notification.id,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    isRead: notification.isRead,
    relatedType: notification.relatedType,
    relatedId: notification.relatedId,
    createdAt: notification.createdAt,
    readAt: notification.readAt,
  });

  return notification;
}

/* ==================== 查询 ==================== */

/**
 * 分页列表。
 *
 * @param query 查询参数
 * @returns 分页结果
 */
export function listNotifications(query: NotificationListQuery): Paginated<Notification> {
  // `group` 与 `type` 同时传时取交集：先按分组展开成类型集合，
  // 若同时给了 type，则以更窄的那个为准
  let types: string[] | undefined;
  if (query.group) types = notificationTypesOfGroup(query.group as NotificationGroup);
  if (query.type) types = types ? types.filter((item) => item === query.type) : [query.type];

  const { rows, total } = notificationRepo.list(
    { types, isRead: query.isRead },
    { page: query.page, pageSize: query.pageSize },
  );

  return {
    list: rows.map(toDto),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

/**
 * 未读数（顶栏红点轮询）。
 *
 * @returns 未读条数
 */
export function getUnreadCount(): number {
  return notificationRepo.countUnread();
}

/**
 * 未读概览。
 *
 * @returns 概览
 */
export function getSummary(): NotificationOverview {
  // 一次取回全部统计字段后本地聚合：分几次查会在两次查询之间出现新通知，
  // 于是「共 8 条」旁边写着「3 条未读」而实际已经是 4 条
  return buildNotificationOverview(
    notificationRepo.listForStats().map((row) => ({
      id: '',
      type: row.type as NotificationType,
      createdAt: row.createdAt,
      isRead: row.isRead,
    })),
  );
}

/* ==================== 写入与状态变更 ==================== */

/**
 * 新建通知（前端记账入口，如番茄钟结束）。
 *
 * @param input 内容
 * @returns 写入的通知
 */
export function createNotification(input: CreateNotificationInput): Notification {
  return insertNotification(input, Date.now());
}

/**
 * 标记单条已读。
 *
 * 重复标记不报错（幂等）：用户双击、或两个标签页各点一次都是正常操作，
 * 报错只会让人以为功能坏了。仓储那层用 CAS 保证 `read_at` 不被刷新。
 *
 * @param id 通知 id
 */
export function markAsRead(id: string): void {
  const row = notificationRepo.findById(id);
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, '通知不存在');

  notificationRepo.markRead(id, Date.now());
}

/**
 * 全部标记已读。
 *
 * @returns 受影响的条数
 */
export function markAllAsRead(): number {
  return notificationRepo.markAllRead(Date.now());
}

/**
 * 删除单条。
 *
 * @param id 通知 id
 */
export function removeNotification(id: string): void {
  if (!notificationRepo.remove(id)) {
    throw new AppError(ERROR_CODES.NOT_FOUND, '通知不存在');
  }
}

/**
 * 清空全部。
 *
 * @returns 删除的条数
 */
export function clearAll(): number {
  return notificationRepo.clearAll();
}

/* ==================== 定时扫描 ==================== */

/**
 * 扫描「即将到期」的待办。
 *
 * ## 提前 0 分钟为什么什么都不产生
 *
 * 设置项的取值是 `0 | 10 | 1440` 分钟，其中 `0` 表示**不提前提醒**。
 * 到期那一刻的提醒由每日逾期汇总负责 —— 若这里也生成一条，
 * 同一个任务会在同一天收到两条内容几乎一样的通知。
 *
 * @param now 当前时间
 * @returns 新产生的条数
 */
export function scanTodoDue(now: number = Date.now()): number {
  if (!getSetting('notify.todoDue')) return 0;

  const aheadMinutes = getSetting('notify.aheadMinutes');
  if (aheadMinutes <= 0) return 0;

  const windowEnd = now + aheadMinutes * 60 * 1000;

  const candidates = todoRepo
    .listForStats()
    .filter(
      (row) =>
        row.status !== 'done' && row.dueAt !== null && row.dueAt >= now && row.dueAt <= windowEnd,
    );

  let created = 0;
  for (const todo of candidates) {
    // ★ 去重：同一个任务今天已经提醒过就不再提醒
    if (alreadyNotifiedToday('todo_due', todo.id, now)) continue;

    const minutesLeft = Math.max(0, Math.round((todo.dueAt! - now) / 60000));

    insertNotification(
      {
        type: 'todo_due',
        title: `「${todo.title}」即将到期`,
        body: `截止 ${formatClock(todo.dueAt!)}，还剩 ${minutesLeft} 分钟`,
        relatedType: 'todo',
        relatedId: todo.id,
      },
      now,
    );

    created += 1;
  }

  return created;
}

/**
 * 扫描「已逾期」的待办，**汇总成一条**。
 *
 * ## 为什么必须合并
 *
 * 设计稿明确要求「合并为一条而非每个任务一条」。个人用了几个月之后，
 * 逾期任务很容易有十几条 —— 每个任务一条通知会在下拉里刷屏，
 * 而它们的处理动作是同一个（重新安排时间），分开显示只是噪音。
 *
 * @param now 当前时间
 * @returns 新产生的条数（0 或 1）
 */
export function scanTodoOverdue(now: number = Date.now()): number {
  if (!getSetting('notify.overdueDigest')) return 0;

  // 早于 DIGEST_HOUR 不生成：半夜弹一条「你有 12 个任务逾期」没有人会觉得有用
  if (new Date(now).getHours() < DIGEST_HOUR) return 0;

  // ★ 去重：当天的汇总只会有一条
  if (alreadyNotifiedToday('todo_overdue', null, now)) return 0;

  // 逾期按本地日判定（截止日早于今天），与 core 的 resolveDueState、
  // todo.repo 的 filter=overdue 同一规则 ——
  // 按 dueAt < now 的时刻比较，会让「今天 00:00 截止」的任务白天被算进逾期汇总
  const dayStart = startOfLocalDay(now);
  const overdue = todoRepo
    .listForStats()
    .filter((row) => row.status !== 'done' && row.dueAt !== null && row.dueAt < dayStart);

  if (overdue.length === 0) return 0;

  const head = overdue
    .slice(0, DIGEST_MAX_ITEMS)
    .map((row) => row.title)
    .join('、');
  const rest = overdue.length > DIGEST_MAX_ITEMS ? ` 等 ${overdue.length} 个` : '';

  insertNotification(
    {
      type: 'todo_overdue',
      title: `${overdue.length} 个任务已逾期`,
      body: `${head}${rest} · 建议重新安排截止日期`,
      /*
       * 汇总通知**刻意不带 relatedId**：它不是一个具体任务，
       * 带上第一个任务会让点击跳转到那里 —— 而用户想看的是「全部逾期」。
       */
      relatedType: null,
      relatedId: null,
    },
    now,
  );

  return 1;
}

/**
 * 执行一次扫描（定时任务调用）。
 *
 * @param now 当前时间
 * @returns 各类型新产生的条数
 */
export function scanNotifications(now: number = Date.now()): {
  due: number;
  overdue: number;
  dateKey: string;
} {
  const due = scanTodoDue(now);
  const overdue = scanTodoOverdue(now);

  return { due, overdue, dateKey: toLocalDateKey(now) };
}
