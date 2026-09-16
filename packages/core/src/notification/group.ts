import {
  NOTIFICATION_GROUPS,
  NOTIFICATION_GROUP_OF,
  type NotificationGroup,
  type NotificationType,
} from '@workbench/shared';
import { DAY_MS, formatClock, startOfLocalDay, toLocalDateKey } from '../time';

/**
 * 通知的按天分组与未读概览。
 *
 * 纯函数：输入原始行、输出可直接渲染的结构 —— 服务端与桌面端共用同一份口径。
 */

/** 通知的最少字段（不绑定完整实体，便于单测） */
export interface NotificationLike {
  id: string;
  type: NotificationType;
  createdAt: number;
  isRead: boolean;
}

/** 按天分组的键 */
export type NotificationDayKey = 'today' | 'yesterday' | 'earlier';

/** 分组展示名 */
const DAY_LABELS: Record<NotificationDayKey, string> = {
  today: '今天',
  yesterday: '昨天',
  // 不叫「更早」之外的任何说法：它是**兜底**分组，
  // 叫「本周」在跨月时会变成假话（今天 1 号，本周的 3 条里可能全是上个月的）
  earlier: '更早',
};

/** 分组顺序（也是展示顺序） */
const DAY_ORDER: NotificationDayKey[] = ['today', 'yesterday', 'earlier'];

/**
 * 判断一条通知落在哪一天。
 *
 * 全部走**本地日**（`startOfLocalDay`）：用 UTC 切日期的话，
 * 晚上 8 点之后产生的通知会显示成「昨天」，
 * 而这个错误只在特定的时区与时间段出现，很难在测试里撞见。
 *
 * @param timestamp 时间
 * @param now 当前时间
 * @returns 分组键
 */
export function notificationDayKey(
  timestamp: number,
  now: number = Date.now(),
): NotificationDayKey {
  const todayStart = startOfLocalDay(now);

  if (timestamp >= todayStart) return 'today';
  if (timestamp >= todayStart - DAY_MS) return 'yesterday';

  return 'earlier';
}

/**
 * 条目右侧的时间文案。
 *
 * 今天/昨天显示**时刻**（`14:24`），更早显示**日期**（`09-13`）。
 * 反过来（今天只显示日期）会让人看不出「这是两小时前的还是今天早上的」，
 * 而更早的条目显示时刻则毫无意义 —— 那天的几点已经不重要了。
 *
 * @param timestamp 时间
 * @param now 当前时间
 * @returns 展示文案
 */
export function notificationTimeLabel(timestamp: number, now: number = Date.now()): string {
  if (notificationDayKey(timestamp, now) === 'earlier') {
    // 只留「月-日」：看板/列表的空间有限，而跨年时「更早」里的年份
    // 靠分组本身已经能推断出来（它必然不是今年）
    return toLocalDateKey(timestamp).slice(5);
  }

  return formatClock(timestamp);
}

/** 一组 */
export interface NotificationDayGroup<T extends NotificationLike> {
  key: NotificationDayKey;
  label: string;
  items: T[];
}

/**
 * 按「今天 / 昨天 / 更早」分组。
 *
 * 保持传入顺序（调用方按 `created_at DESC` 取），**不做二次排序**：
 * 服务端已经排好了，这里再排一次会让「按时间倒序」这个约定
 * 有两个实现点，日后改一处就会不一致。
 *
 * 空分组不返回：界面上出现一个「更早 0」的标题是噪音。
 *
 * @param items 通知（应已按时间倒序）
 * @param now 当前时间
 * @returns 分组列表
 */
export function groupNotificationsByDay<T extends NotificationLike>(
  items: readonly T[],
  now: number = Date.now(),
): Array<NotificationDayGroup<T>> {
  const buckets = new Map<NotificationDayKey, T[]>();

  for (const item of items) {
    const key = notificationDayKey(item.createdAt, now);
    const list = buckets.get(key);
    if (list) list.push(item);
    else buckets.set(key, [item]);
  }

  return DAY_ORDER.filter((key) => buckets.has(key)).map((key) => ({
    key,
    label: DAY_LABELS[key],
    items: buckets.get(key) as T[],
  }));
}

/**
 * 通知概览。
 *
 * ⚠️ 每个分组同时给 **总量与未读**，两者缺一不可：
 * 界面上的筛选页签显示的是**总量**（设计稿「全部 8 / 待办 3 / 番茄钟 2 / 系统 3」
 * 里三个分组之和正好等于全部），而右侧概览卡显示的是**未读数**。
 * 只给其中一个的话，另一处就得靠前端在某页数据里数数 ——
 * 而那是**当前页**的数量，翻页之后它会变成一个错误的数字。
 */
export interface NotificationOverview {
  total: number;
  unread: number;
  recentTotal: number;
  groups: Array<{ group: NotificationGroup; total: number; unread: number }>;
}

/**
 * 构造未读概览。
 *
 * @param items 通知
 * @param options 近 N 天与当前时间
 * @returns 概览（分组的未读数只含 > 0 的项，顺序固定）
 */
export function buildNotificationOverview(
  items: readonly NotificationLike[],
  options: { recentDays?: number; now?: number } = {},
): NotificationOverview {
  const now = options.now ?? Date.now();
  const recentDays = Math.max(1, options.recentDays ?? 7);
  const recentFrom = startOfLocalDay(now) - (recentDays - 1) * DAY_MS;

  const totalByGroup = new Map<NotificationGroup, number>();
  const unreadByGroup = new Map<NotificationGroup, number>();
  let unread = 0;
  let recentTotal = 0;

  for (const item of items) {
    const group = NOTIFICATION_GROUP_OF[item.type];
    totalByGroup.set(group, (totalByGroup.get(group) ?? 0) + 1);

    // 已读的也要计入「近 7 天共几条」——那是**总量**统计，不是未读统计
    if (item.createdAt >= recentFrom) recentTotal += 1;

    if (item.isRead) continue;

    unread += 1;
    unreadByGroup.set(group, (unreadByGroup.get(group) ?? 0) + 1);
  }

  return {
    total: items.length,
    unread,
    recentTotal,
    // 按固定顺序输出，且只保留**有内容的分组**：
    // 一个空分组在页签上只会多出来一个永远点不出东西的按钮
    groups: NOTIFICATION_GROUPS.filter((group) => (totalByGroup.get(group) ?? 0) > 0).map(
      (group) => ({
        group,
        total: totalByGroup.get(group) as number,
        unread: unreadByGroup.get(group) ?? 0,
      }),
    ),
  };
}

/**
 * 把「分组键」转成类型集合（供服务端按分组筛选时构造 SQL 条件）。
 *
 * 抽在这里而不是让服务端自己写：分组与类型的对应关系只有一份
 * （`NOTIFICATION_GROUP_OF`），反向查一次即可 ——
 * 在服务端手写 `['todo_due', 'todo_overdue']` 的话，
 * 日后新增一个待办类类型时，筛选会静默地漏掉它。
 *
 * @param group 分组
 * @returns 属于该分组的类型
 */
export function notificationTypesOfGroup(group: NotificationGroup): NotificationType[] {
  return (Object.keys(NOTIFICATION_GROUP_OF) as NotificationType[]).filter(
    (type) => NOTIFICATION_GROUP_OF[type] === group,
  );
}
