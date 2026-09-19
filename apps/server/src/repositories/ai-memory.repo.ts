import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db';
import { aiMemories } from '../db/schema';

/**
 * AI 记忆仓储：只做存取，不判断业务语义。
 *
 * 记忆条目量级是个人的几十条，不需要分页 —— 列表接口一次性全量返回，
 * 注入系统提示词也是全量注入，两处的口径天然一致。
 */

export type MemoryRow = typeof aiMemories.$inferSelect;
export type MemoryInsert = typeof aiMemories.$inferInsert;

/**
 * 全量列出记忆（按创建时间升序：老的在前，注入提示词的顺序稳定）。
 *
 * @returns 记忆行列表
 */
export function listAll(): MemoryRow[] {
  return getDb().select().from(aiMemories).orderBy(asc(aiMemories.createdAt)).all();
}

/**
 * 按 id 查记忆。
 *
 * @param id 记忆 id
 * @returns 记忆行；不存在为 null
 */
export function findById(id: string): MemoryRow | null {
  return getDb().select().from(aiMemories).where(eq(aiMemories.id, id)).limit(1).all()[0] ?? null;
}

/**
 * 插入记忆。
 *
 * @param row 记忆行
 */
export function insert(row: MemoryInsert): void {
  getDb().insert(aiMemories).values(row).run();
}

/**
 * 删除记忆。
 *
 * @param id 记忆 id
 * @returns 是否确实删除了一行
 */
export function remove(id: string): boolean {
  const result = getDb().delete(aiMemories).where(eq(aiMemories.id, id)).run();
  return Number(result.changes) > 0;
}
