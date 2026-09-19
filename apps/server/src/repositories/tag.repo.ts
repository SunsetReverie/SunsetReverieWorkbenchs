import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { TagScope } from '@workbench/shared';
import { getDb } from '../db';
import { bookmarkTags, bookmarks, noteTags, notes, tags, todoTags, todos } from '../db/schema';

/**
 * 标签仓储。
 *
 * 标签**按模块隔离**（scope：todo / note / bookmark）：同名标签在不同模块
 * 互不冲突（唯一约束 `(scope, name)`），所有查询都必须带 scope 条件 ——
 * 漏掉 scope 的查询会把别的模块的标签漏进来，且不会有任何报错。
 *
 * ## 使用次数有两份口径，这是刻意的
 *
 * - `listWithUsage()`：**只算待办关联**。待办侧栏的标签云用它，
 *   而那里的标签是**筛选入口** —— 把「只被笔记用过」的标签列进去，
 *   点一下什么也筛不出来，反而像坏了。隔离后它同时只返回 todo 标签。
 * - `listWithGlobalUsage(scope)`：**本作用域内的合计**。`GET /tags` 用它，
 *   那是给「标签选择器」这类**字典**场景用的。
 *
 * 隔离之后两份口径的差异缩小成了「是否排除软删实体」这一层，
 * 保留两份是因为调用语义不同（筛选云 vs 字典），合并反而要加参数区分。
 */

/** 标签行 */
export type TagRow = typeof tags.$inferSelect;

/** 带使用次数的标签行 */
export interface TagWithUsageRow extends TagRow {
  usageCount: number;
}

/**
 * 列出某作用域的全部标签。
 *
 * @param scope 标签作用域
 * @returns 按创建时间升序
 */
export function listAll(scope: TagScope): TagRow[] {
  return getDb().select().from(tags).where(eq(tags.scope, scope)).orderBy(tags.createdAt).all();
}

/**
 * 列出 todo 标签及其使用次数（供待办侧栏的标签云）。
 *
 * 使用次数用**关联子查询**而不是 `LEFT JOIN + GROUP BY`：
 * 后者要过滤「已软删的待办」，而过滤条件一旦写进 WHERE，
 * LEFT JOIN 就退化成 INNER JOIN —— 没有任何待办关联的标签会整个消失。
 * 要修得把条件挪进 ON 子句，可读性反而更差。
 *
 * @returns 按使用次数倒序
 */
export function listWithUsage(): TagWithUsageRow[] {
  /*
   * ⚠️ 与 `listWithGlobalUsage` 同一个坑：必须显式限定成 `"tags"."id"`。
   *
   * 这里原本写的是 `${tags.id}`，drizzle 会渲染成不带表名的 `"id"`，
   * 而这段 SQL 在子查询里 —— 那里的 `"id"` 解析成子查询自己那张表的列，
   * 于是条件永远不成立，用量**恒为 0**。
   *
   * 这个 bug 一直存在却没被发现：标签云只显示名字、不显示这个数字，
   * `ORDER BY usage_count DESC` 在全是 0 时就退化成按名称排序，
   * 看起来完全正常。是「加一个会显示用量的选择器」才把它照出来的。
   */
  const tagIdColumn = sql`${sql.identifier('tags')}.${sql.identifier('id')}`;

  const usageCount = sql<number>`(
    SELECT COUNT(*)
    FROM ${todoTags} tt
    JOIN ${todos} t ON t.id = tt.todo_id
    WHERE tt.tag_id = ${tagIdColumn} AND t.deleted_at IS NULL
  )`;

  return getDb()
    .select({
      id: tags.id,
      name: tags.name,
      scope: tags.scope,
      color: tags.color,
      createdAt: tags.createdAt,
      usageCount,
    })
    .from(tags)
    .where(eq(tags.scope, 'todo'))
    .orderBy(desc(usageCount), tags.name)
    .all();
}

/**
 * 本作用域内各关联表的用量子查询（排除软删实体）。
 *
 * 删掉一篇笔记之后，它用过的标签不该继续记着那个用量。
 *
 * @param scope 标签作用域
 * @param tagIdColumn 外层 tags 表的 id 列（必须带表名限定，见上）
 * @returns 用量子查询
 */
function usageSubQuery(scope: TagScope, tagIdColumn: SQL): SQL<number> {
  switch (scope) {
    case 'todo':
      return sql<number>`(
        SELECT COUNT(*) FROM ${todoTags} tt
        JOIN ${todos} t ON t.id = tt.todo_id
        WHERE tt.tag_id = ${tagIdColumn} AND t.deleted_at IS NULL
      )`;
    case 'note':
      return sql<number>`(
        SELECT COUNT(*) FROM ${noteTags} nt
        JOIN ${notes} n ON n.id = nt.note_id
        WHERE nt.tag_id = ${tagIdColumn} AND n.deleted_at IS NULL
      )`;
    case 'bookmark':
      return sql<number>`(
        SELECT COUNT(*) FROM ${bookmarkTags} bt
        JOIN ${bookmarks} b ON b.id = bt.bookmark_id
        WHERE bt.tag_id = ${tagIdColumn} AND b.deleted_at IS NULL
      )`;
  }
}

/**
 * 列出某作用域的全部标签，使用次数**只统计本作用域**的关联。
 *
 * 与 `listWithUsage()` 的区别见文件头：那份是待办侧栏的筛选云，
 * 这份是标签选择器的字典用量。
 *
 * ⚠️ 子查询里的列必须显式限定成 `"tags"."id"`，不能写 `${tags.id}`。
 *
 * drizzle 在这里把 `${tags.id}` 渲染成**不带表名的** `"id"`
 * （它按「外层查询里这个列没有歧义」来处理）。而这段 SQL 位于
 * **子查询内部**，那里的 `"id"` 会先解析成子查询自己那张表的列 ——
 * 于是 `tt.tag_id = "id"` 永远匹配不上，用量恒为 0，且**不报任何错**。
 *
 * 这个坑是靠打印生成的 SQL（`.toSQL()`）才定位到的：手写同样逻辑的
 * SQL 结果正确，说明问题不在思路而在渲染。测试先发现的症状是
 * 「四条用量断言全部期望 1、实得 0」。
 *
 * @param scope 标签作用域
 * @returns 按用量倒序的标签列表
 */
export function listWithGlobalUsage(scope: TagScope): TagWithUsageRow[] {
  const tagIdColumn = sql`${sql.identifier('tags')}.${sql.identifier('id')}`;
  const usageCount = usageSubQuery(scope, tagIdColumn);

  return getDb()
    .select({
      id: tags.id,
      name: tags.name,
      scope: tags.scope,
      color: tags.color,
      createdAt: tags.createdAt,
      usageCount,
    })
    .from(tags)
    .where(eq(tags.scope, scope))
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
 * 在某作用域内按名称查标签（用于重名判断）。
 *
 * @param name 标签名
 * @param scope 标签作用域
 * @returns 标签行；不存在时为 null
 */
export function findByName(name: string, scope: TagScope): TagRow | null {
  return (
    getDb()
      .select()
      .from(tags)
      .where(and(eq(tags.name, name), eq(tags.scope, scope)))
      .limit(1)
      .all()[0] ?? null
  );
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
 * 关联行由 `ON DELETE CASCADE` 清理 —— 注意这**不会**删除实体本身，
 * 只是解除关联（标签是组织手段，不是内容）。

 * @param id 标签 id
 * @returns 是否确实删掉一行
 */
export function remove(id: string): boolean {
  const result = getDb().delete(tags).where(eq(tags.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 过滤出**本作用域内**实际存在的标签 id。
 *
 * 用于写入关联前剔除无效 id：调用方传了不存在的标签时应当静默忽略，
 * 而不是让整条实体因为一个失效标签而创建失败。
 * scope 条件同时挡住「把笔记标签挂到待办上」这类跨域引用 ——
 * 前端传错字典时，表现是标签被静默丢弃，而不是数据被写脏。
 *
 * @param scope 标签作用域
 * @param ids 候选标签 id
 * @returns 真实存在的 id 列表
 */
export function filterExistingIds(scope: TagScope, ids: readonly string[]): string[] {
  if (ids.length === 0) return [];
  const rows = getDb()
    .select({ id: tags.id })
    .from(tags)
    .where(
      and(
        eq(tags.scope, scope),
        sql`${tags.id} IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .all();
  const existing = new Set(rows.map((row) => row.id));
  return ids.filter((id) => existing.has(id));
}
