import { and, asc, desc, eq, gte, lte } from 'drizzle-orm';
import { getDb } from '../db';
import { scheduleEntries } from '../db/schema';

/** 日程仓储：只负责 SQL，不含业务校验。 */

/** 日程记录行 */
export type ScheduleRow = typeof scheduleEntries.$inferSelect;

/** 日程写入行 */
export type ScheduleInsert = typeof scheduleEntries.$inferInsert;

/**
 * 按 id 查一条日程。
 *
 * @param id 日程 id
 * @returns 记录行；不存在为 null
 */
export function findById(id: string): ScheduleRow | null {
  return (
    getDb().select().from(scheduleEntries).where(eq(scheduleEntries.id, id)).limit(1).all()[0] ??
    null
  );
}

/**
 * 按本地日期区间查列表。
 *
 * 日期倒序让最近的日程在前；同一天按开始时刻升序，全天日程排在有时间之前。
 *
 * @param options 日期区间与条数上限
 * @returns 记录行
 */
export function list(options: { from?: string; to?: string; limit: number }): ScheduleRow[] {
  const conditions = [];
  if (options.from) conditions.push(gte(scheduleEntries.date, options.from));
  if (options.to) conditions.push(lte(scheduleEntries.date, options.to));

  return getDb()
    .select()
    .from(scheduleEntries)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(
      desc(scheduleEntries.date),
      asc(scheduleEntries.startTime),
      desc(scheduleEntries.createdAt),
    )
    .limit(options.limit)
    .all();
}

/**
 * 新增日程。
 *
 * @param row 写入行
 */
export function create(row: ScheduleInsert): void {
  getDb().insert(scheduleEntries).values(row).run();
}

/**
 * 更新日程（不覆盖 id 与 createdAt）。
 *
 * @param row 写入行，id 用于定位
 */
export function update(row: ScheduleInsert): void {
  getDb()
    .update(scheduleEntries)
    .set({
      title: row.title,
      type: row.type,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      note: row.note,
      updatedAt: row.updatedAt,
    })
    .where(eq(scheduleEntries.id, row.id))
    .run();
}

/**
 * 删除日程。
 *
 * @param id 日程 id
 */
export function remove(id: string): void {
  getDb().delete(scheduleEntries).where(eq(scheduleEntries.id, id)).run();
}
