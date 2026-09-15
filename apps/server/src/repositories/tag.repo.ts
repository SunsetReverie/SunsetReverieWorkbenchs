import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { tags, todoTags, todos } from '../db/schema';

/**
 * 标签仓储。
 *
 * 标签是**跨模块共用**的（待办 / 笔记 / 收藏），因此这里不按模块隔离。
 * 使用次数按模块分别统计，待办模块只算 todo_tags。
 */

/** 标签行 */
export type TagRow = typeof tags.$inferSelect;

/** 带使用次数的标签行 */
export interface TagWithUsageRow extends TagRow {
  usageCount: number;
}

/**
 * 列出全部标签。
 *
 * @returns 按创建时间升序
 */
export function listAll(): TagRow[] {
  return getDb().select().from(tags).orderBy(tags.createdAt).all();
}

/**
 * 列出标签及其使用次数（供标签云）。
 *
 * 使用次数用**关联子查询**而不是 `LEFT JOIN + GROUP BY`：
 * 后者要过滤「已软删的待办」，而过滤条件一旦写进 WHERE，
 * LEFT JOIN 就退化成 INNER JOIN —— 没有任何待办关联的标签会整个消失。
 * 要修得把条件挪进 ON 子句，可读性反而更差。
 *
 * @returns 按使用次数倒序
 */
export function listWithUsage(): TagWithUsageRow[] {
  const usageCount = sql<number>`(
    SELECT COUNT(*)
    FROM ${todoTags} tt
    JOIN ${todos} t ON t.id = tt.todo_id
    WHERE tt.tag_id = ${tags.id} AND t.deleted_at IS NULL
  )`;

  return getDb()
    .select({
      id: tags.id,
      name: tags.name,
      color: tags.color,
      createdAt: tags.createdAt,
      usageCount,
    })
    .from(tags)
    .orderBy(desc(usageCount), tags.name)
    .all();
}

/**
 * 按 id 查标签。
 *
 * @param id 标签 id
 * @returns 标签行；不存在时为 null
 */
export function findById(id: string): TagRow | null {
  return getDb().select().from(tags).where(eq(tags.id, id)).limit(1).all()[0] ?? null;
}

/**
 * 按名称查标签（用于重名判断）。
 *
 * @param name 标签名
 * @returns 标签行；不存在时为 null
 */
export function findByName(name: string): TagRow | null {
  return getDb().select().from(tags).where(eq(tags.name, name)).limit(1).all()[0] ?? null;
}

/**
 * 插入标签。
 *
 * @param row 标签行
 */
export function insert(row: TagRow): void {
  getDb().insert(tags).values(row).run();
}

/**
 * 更新标签。
 *
 * @param id 标签 id
 * @param patch 待更新字段
 * @returns 是否确实改到一行
 */
export function update(id: string, patch: Partial<Pick<TagRow, 'name' | 'color'>>): boolean {
  const result = getDb().update(tags).set(patch).where(eq(tags.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 删除标签。
 *
 * 关联行由 `ON DELETE CASCADE` 清理 —— 注意这**不会**删除待办本身，
 * 只是解除关联（标签是组织手段，不是内容）。
 *
 * @param id 标签 id
 * @returns 是否确实删掉一行
 */
export function remove(id: string): boolean {
  const result = getDb().delete(tags).where(eq(tags.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 过滤出实际存在的标签 id。
 *
 * 用于写入关联前剔除无效 id：调用方传了不存在的标签时应当静默忽略，
 * 而不是让整条待办因为一个失效标签而创建失败。
 *
 * @param ids 候选标签 id
 * @returns 真实存在的 id 列表
 */
export function filterExistingIds(ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const rows = getDb()
    .select({ id: tags.id })
    .from(tags)
    .where(
      sql`${tags.id} IN (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .all();
  const existing = new Set(rows.map((row) => row.id));
  return ids.filter((id) => existing.has(id));
}
