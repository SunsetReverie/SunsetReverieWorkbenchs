import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { getDb } from '../db';
import { moodEntries } from '../db/schema';

/**
 * 今日心情仓储。
 *
 * 「一天一条」由数据库唯一索引保证，不在仓储里先查再决定插还是改 ——
 * 并发请求下先查再写会漏，唯一键冲突才是可靠的最后防线。
 */

/** 心情记录行 */
export type MoodRow = typeof moodEntries.$inferSelect;

/** 心情写入载荷 */
export type MoodInsert = typeof moodEntries.$inferInsert;

/**
 * 按日期查记录。
 *
 * @param date 本地日期 `YYYY-MM-DD`
 * @returns 记录行；不存在为 null
 */
export function findByDate(date: string): MoodRow | null {
  return (
    getDb().select().from(moodEntries).where(eq(moodEntries.date, date)).limit(1).all()[0] ?? null
  );
}

/**
 * 按日期 upsert。
 *
 * @param row 写入行；`date` 命中唯一索引时更新心情与备注
 */
export function upsert(row: MoodInsert): void {
  getDb()
    .insert(moodEntries)
    .values(row)
    .onConflictDoUpdate({
      target: moodEntries.date,
      set: {
        mood: row.mood,
        note: row.note,
        updatedAt: row.updatedAt,
      },
    })
    .run();
}

/**
 * 历史列表（按日期倒序）。
 *
 * @param options 日期区间与条数上限
 * @returns 记录行
 */
export function list(options: { from?: string; to?: string; limit: number }): MoodRow[] {
  const conditions = [];
  if (options.from) conditions.push(gte(moodEntries.date, options.from));
  if (options.to) conditions.push(lte(moodEntries.date, options.to));

  return getDb()
    .select()
    .from(moodEntries)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(moodEntries.date))
    .limit(options.limit)
    .all();
}
