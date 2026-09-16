import { and, count, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm';
import { getDb } from '../db';
import { notifications } from '../db/schema';

/**
 * 通知仓储。
 *
 * 与其它仓储同样的边界：只做存取，不判断业务语义，不抛业务异常。
 * 「同一天只产生一条」这类规则属于语义，放在 service 层。
 */

/** 通知行 */
export type NotificationRow = typeof notifications.$inferSelect;

/** 通知写入载荷 */
export type NotificationInsert = typeof notifications.$inferInsert;

/** 列表筛选条件 */
export interface NotificationFilters {
  types?: readonly string[];
  isRead?: boolean;
}

/**
 * 组装筛选条件。
 *
 * @param filters 筛选条件
 * @returns SQL 条件（无条件时为 undefined）
 */
function buildWhere(filters: NotificationFilters): SQL | undefined {
  const conditions: SQL[] = [];

  // 空数组表示「这个分组下没有任何类型」——必须返回空结果，
  // 而不是「没有条件因此返回全部」（那会让筛选静默地失效）
  if (filters.types) {
    if (filters.types.length === 0) return sql`1 = 0`;
    conditions.push(inArray(notifications.type, [...filters.types]));
  }

  if (filters.isRead !== undefined) {
    conditions.push(eq(notifications.isRead, filters.isRead));
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

/**
 * 写入一条通知。
 *
 * @param row 载荷
 */
export function insert(row: NotificationInsert): void {
  getDb().insert(notifications).values(row).run();
}

/**
 * 按 id 取一条。
 *
 * @param id 通知 id
 * @returns 行；不存在为 null
 */
export function findById(id: string): NotificationRow | null {
  return getDb().select().from(notifications).where(eq(notifications.id, id)).all()[0] ?? null;
}

/**
 * 分页列表（按创建时间倒序）。
 *
 * @param filters 筛选条件
 * @param pagination 分页
 * @returns 行列表与总数
 */
export function list(
  filters: NotificationFilters,
  pagination: { page: number; pageSize: number },
): { rows: NotificationRow[]; total: number } {
  const where = buildWhere(filters);

  const totalRow = getDb().select({ value: count() }).from(notifications).where(where).all()[0];

  const rows = getDb()
    .select()
    .from(notifications)
    .where(where)
    .orderBy(desc(notifications.createdAt))
    .limit(pagination.pageSize)
    .offset((pagination.page - 1) * pagination.pageSize)
    .all();

  return { rows, total: Number(totalRow?.value ?? 0) };
}

/**
 * 全部通知（概览统计用）。
 *
 * 概览要算「未读总数 + 按分组的未读数 + 近 7 天条数」，
 * 三个数字必须来自**同一批数据** —— 分三次查会在两次查询之间
 * 出现新通知，于是「共 8 条」旁边写着「3 条未读」而实际是 4 条。
 *
 * 只取统计用得上的三个字段，不把正文整行拉回来。
 *
 * @returns 精简的行
 */
export function listForStats(): Array<{
  type: string;
  isRead: boolean;
  createdAt: number;
}> {
  return getDb()
    .select({
      type: notifications.type,
      isRead: notifications.isRead,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .all();
}

/**
 * 未读数（顶栏红点轮询用）。
 *
 * 直接 `COUNT(*)`，不做冗余计数列 —— 与真实数据不一致的计数列
 * 是更难排查的问题：界面上会出现一个永远消不掉的广告红点。
 *
 * @returns 未读条数
 */
export function countUnread(): number {
  const row = getDb()
    .select({ value: count() })
    .from(notifications)
    .where(eq(notifications.isRead, false))
    .all()[0];

  return Number(row?.value ?? 0);
}

/**
 * 数某个「本地日窗口」内是否已有同类通知（幂等去重用）。
 *
 * 时间窗口由调用方按**本地日**算好后传入，这里不做时区判断 ——
 * 仓储不该知道「本地日」是什么（见 notifications.service.ts 的说明）。
 *
 * @param type 通知类型
 * @param relatedId 关联实体 id；`null` 表示不关联（如「逾期汇总」）
 * @param from 窗口起点（含）
 * @param to 窗口终点（不含）
 * @returns 已存在的条数
 */
export function countOnDay(
  type: string,
  relatedId: string | null,
  from: number,
  to: number,
): number {
  const row = getDb()
    .select({ value: count() })
    .from(notifications)
    .where(
      and(
        eq(notifications.type, type),
        // `related_id` 可以为空，而 SQL 里 `= NULL` 永远不成立 ——
        // 漏掉这个分支的症状是「逾期汇总每天产生一条」，即去重完全失效
        relatedId === null
          ? isNull(notifications.relatedId)
          : eq(notifications.relatedId, relatedId),
        gte(notifications.createdAt, from),
        lt(notifications.createdAt, to),
      ),
    )
    .all()[0];

  return Number(row?.value ?? 0);
}

/**
 * 标记单条已读。
 *
 * ⚠️ 带 `is_read = 0` 条件（CAS）：重复标记不该刷新 `read_at` ——
 * 「什么时候读的」应该保持第一次的时间，否则列表上「刚刚读过」的排序会乱跳。
 *
 * @param id 通知 id
 * @param now 当前时间
 * @returns 是否确实从「未读」变成了「已读」
 */
export function markRead(id: string, now: number): boolean {
  const result = getDb()
    .update(notifications)
    .set({ isRead: true, readAt: now })
    .where(and(eq(notifications.id, id), eq(notifications.isRead, false)))
    .run();

  return Number(result.changes) > 0;
}

/**
 * 全部标记已读。
 *
 * 同样带 `is_read = 0` 条件：否则会把已有的 `read_at` 全部刷成现在，
 * 把「历史阅读时间」这个信息抹掉。
 *
 * @param now 当前时间
 * @returns 受影响的条数
 */
export function markAllRead(now: number): number {
  const result = getDb()
    .update(notifications)
    .set({ isRead: true, readAt: now })
    .where(eq(notifications.isRead, false))
    .run();

  return Number(result.changes);
}

/**
 * 删除单条。
 *
 * @param id 通知 id
 * @returns 是否确实删掉了一行
 */
export function remove(id: string): boolean {
  const result = getDb().delete(notifications).where(eq(notifications.id, id)).run();

  return Number(result.changes) > 0;
}

/**
 * 清空全部。
 *
 * @returns 删除的条数
 */
export function clearAll(): number {
  const result = getDb().delete(notifications).run();

  return Number(result.changes);
}
