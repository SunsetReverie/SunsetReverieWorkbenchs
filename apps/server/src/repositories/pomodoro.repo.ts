import { and, count, eq, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { pomodoroSessions } from '../db/schema';

/**
 * 番茄钟仓储。
 *
 * ⚠️ 这里**刻意不做任何按天聚合**。
 *
 * 文档明确要求：「今天/本周/本月」的边界必须按**本地时区**计算，
 * 因此所有按天的分组都在服务层用 `packages/core` 的纯函数做。
 * 若图省事写一句 `GROUP BY date(started_at)`，得到的会是 UTC 日的聚合 ——
 * 对 UTC+8 的用户来说，每天晚上 8 点之后的记录都会被算到「明天」，
 * 而且这个错误在界面上完全看不出来，只是数字对不上。
 */

/** 会话行 */
export type SessionRow = typeof pomodoroSessions.$inferSelect;

/** 会话写入载荷 */
export type SessionInsert = typeof pomodoroSessions.$inferInsert;

/**
 * 按 id 查会话。
 *
 * @param id 会话 id
 * @returns 会话行；不存在为 null
 */
export function findById(id: string): SessionRow | null {
  return (
    getDb().select().from(pomodoroSessions).where(eq(pomodoroSessions.id, id)).limit(1).all()[0] ??
    null
  );
}

/**
 * 插入会话。
 *
 * @param row 会话行
 */
export function insert(row: SessionInsert): void {
  getDb().insert(pomodoroSessions).values(row).run();
}

/**
 * 更新会话。
 *
 * @param id 会话 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function update(id: string, patch: Partial<SessionInsert>): boolean {
  const result = getDb()
    .update(pomodoroSessions)
    .set(patch)
    .where(eq(pomodoroSessions.id, id))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 取某个时间区间内的会话（按开始时间倒序）。
 *
 * @param options 区间、筛选与分页
 * @returns 会话行与总数
 */
export function listByRange(options: {
  from?: number;
  to?: number;
  todoId?: string;
  focusOnly?: boolean;
  limit: number;
  offset: number;
}): { rows: SessionRow[]; total: number } {
  const conditions = [];

  if (options.from !== undefined) conditions.push(gte(pomodoroSessions.startedAt, options.from));
  if (options.to !== undefined) conditions.push(lt(pomodoroSessions.startedAt, options.to));
  if (options.todoId) conditions.push(eq(pomodoroSessions.todoId, options.todoId));
  if (options.focusOnly) conditions.push(eq(pomodoroSessions.phase, 'focus'));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const totalRow = getDb().select({ value: count() }).from(pomodoroSessions).where(where).all()[0];

  const rows = getDb()
    .select()
    .from(pomodoroSessions)
    .where(where)
    .orderBy(sql`${pomodoroSessions.startedAt} DESC`)
    .limit(options.limit)
    .offset(options.offset)
    .all();

  return { rows, total: Number(totalRow?.value ?? 0) };
}

/**
 * 取区间内全部会话（统计用，不分页）。
 *
 * @param from 起始时间
 * @param to 结束时间
 * @returns 会话行列表
 */
export function listAllInRange(from: number, to: number): SessionRow[] {
  return getDb()
    .select()
    .from(pomodoroSessions)
    .where(and(gte(pomodoroSessions.startedAt, from), lt(pomodoroSessions.startedAt, to)))
    .all();
}

/**
 * 取某个时间点之后的「已完成专注」会话（连续天数统计用）。
 *
 * 只取 `started_at` 与两个时长字段：连续天数只关心「哪几天有完成记录」，
 * 把整行取回来是浪费。窗口由调用方按需给（通常半年，足够覆盖任何合理 streak）。
 *
 * @param from 起始时间
 * @returns 精简的会话记录
 */
export function listCompletedFocusSince(from: number): Array<{
  startedAt: number;
  phase: string;
  actualSeconds: number;
  completed: boolean;
  interrupted: boolean;
}> {
  return getDb()
    .select({
      startedAt: pomodoroSessions.startedAt,
      phase: pomodoroSessions.phase,
      actualSeconds: pomodoroSessions.actualSeconds,
      completed: pomodoroSessions.completed,
      interrupted: pomodoroSessions.interrupted,
    })
    .from(pomodoroSessions)
    .where(
      and(
        gte(pomodoroSessions.startedAt, from),
        eq(pomodoroSessions.phase, 'focus'),
        eq(pomodoroSessions.completed, true),
      ),
    )
    .all();
}

/**
 * 取「早已该结束但始终没有收尾」的会话。
 *
 * 这类记录来自应用被强杀、浏览器崩溃等情况。它们既不完成也不中断，
 * 会永久留在库里，而且每次统计都要被读一遍。
 *
 * @param before 开始时间早于此值的开放会话会被返回
 * @returns 会话行列表
 */
export function listStaleOpen(before: number): SessionRow[] {
  return getDb()
    .select()
    .from(pomodoroSessions)
    .where(and(isNull(pomodoroSessions.endedAt), lt(pomodoroSessions.startedAt, before)))
    .all();
}

/**
 * 按任务聚合专注秒数（不含中断的会话）。
 *
 * ⚠️ 这里用的是 SQL 聚合而不是按天分组，因此**不涉及时区问题** ——
 * 按任务聚合与「哪一天」无关。
 *
 * @param from 起始时间
 * @returns 任务 id（`null` 表示自由专注）与专注秒数
 */
export function focusSecondsByTodo(
  from: number,
): Array<{ todoId: string | null; seconds: number }> {
  return getDb()
    .select({
      todoId: pomodoroSessions.todoId,
      seconds: sql<number>`SUM(${pomodoroSessions.actualSeconds})`,
    })
    .from(pomodoroSessions)
    .where(
      and(
        gte(pomodoroSessions.startedAt, from),
        eq(pomodoroSessions.phase, 'focus'),
        eq(pomodoroSessions.completed, true),
        isNotNull(pomodoroSessions.actualSeconds),
      ),
    )
    .groupBy(pomodoroSessions.todoId)
    .all()
    .map((row) => ({ todoId: row.todoId, seconds: Number(row.seconds ?? 0) }));
}

/**
 * 全部会话条数（健康检查 / 概览用）。
 *
 * @returns 记录数
 */
export function totalCount(): number {
  const row = getDb().select({ value: count() }).from(pomodoroSessions).all()[0];
  return Number(row?.value ?? 0);
}
