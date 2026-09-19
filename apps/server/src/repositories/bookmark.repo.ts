import { and, count, eq, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import type { BookmarkListQuery } from '@workbench/shared';
import { getDb } from '../db';
import { bookmarkCategories, bookmarkTags, bookmarks } from '../db/schema';

/**
 * 收藏仓储（收藏与分类同属一个聚合）。
 *
 * 与其它模块一致：只做存取，不判断业务语义，不抛业务异常。
 */

/** 收藏行 */
export type BookmarkRow = typeof bookmarks.$inferSelect;

/** 收藏写入载荷 */
export type BookmarkInsert = typeof bookmarks.$inferInsert;

/** 分类行 */
export type CategoryRow = typeof bookmarkCategories.$inferSelect;

/* ==================== 分类 ==================== */

/**
 * 列出全部分类。
 *
 * @returns 按 sortOrder 升序
 */
export function listCategories(): CategoryRow[] {
  return getDb()
    .select()
    .from(bookmarkCategories)
    .orderBy(sql`${bookmarkCategories.sortOrder} ASC`, sql`${bookmarkCategories.createdAt} ASC`)
    .all();
}

/**
 * 按 id 查分类。
 *
 * @param id 分类 id
 * @returns 分类行；不存在时为 null
 */
export function findCategoryById(id: string): CategoryRow | null {
  return (
    getDb()
      .select()
      .from(bookmarkCategories)
      .where(eq(bookmarkCategories.id, id))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 分类 → 收藏数量。
 *
 * @returns 分类 id → 收藏数
 */
export function countByCategory(): Map<string, number> {
  const rows = getDb()
    .select({ categoryId: bookmarks.categoryId, value: count() })
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .groupBy(bookmarks.categoryId)
    .all();

  const result = new Map<string, number>();
  for (const row of rows) {
    if (row.categoryId) result.set(row.categoryId, Number(row.value));
  }
  return result;
}

/**
 * 统计未分类的收藏数。
 *
 * @returns 未分类且未删除的收藏数
 */
export function countUncategorized(): number {
  const row = getDb()
    .select({ value: count() })
    .from(bookmarks)
    .where(and(isNull(bookmarks.deletedAt), isNull(bookmarks.categoryId)))
    .all()[0];
  return Number(row?.value ?? 0);
}

/**
 * 插入分类。
 *
 * @param row 分类行
 */
export function insertCategory(row: CategoryRow): void {
  getDb().insert(bookmarkCategories).values(row).run();
}

/**
 * 更新分类。
 *
 * @param id 分类 id
 * @param patch 待更新字段
 * @returns 是否确实改到一行
 */
export function updateCategory(
  id: string,
  patch: Partial<Pick<CategoryRow, 'name' | 'sortOrder'>>,
): boolean {
  const result = getDb()
    .update(bookmarkCategories)
    .set(patch)
    .where(eq(bookmarkCategories.id, id))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 删除分类。
 *
 * 关联收藏的 `category_id` 由外键 `ON DELETE SET NULL` 置空（归入未分类），
 * **不删除收藏** —— 分类只是组织手段。
 *
 * @param id 分类 id
 * @returns 是否确实删掉一行
 */
export function removeCategory(id: string): boolean {
  const result = getDb().delete(bookmarkCategories).where(eq(bookmarkCategories.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 按名字查分类（忽略大小写，与 `createCategory` 的判重规则一致）。
 *
 * 批量导入按文件夹归类时用：先查再建，避免同名分类重复创建。
 *
 * @param name 分类名
 * @returns 分类行；不存在时为 null
 */
export function findCategoryByName(name: string): CategoryRow | null {
  const rows = getDb().select().from(bookmarkCategories).all();
  return rows.find((row) => row.name.toLowerCase() === name.toLowerCase()) ?? null;
}

/* ==================== 收藏 ==================== */

/**
 * 按 id 查未删除的收藏。
 *
 * @param id 收藏 id
 * @returns 收藏行；不存在或已软删时为 null
 */
export function findById(id: string): BookmarkRow | null {
  return (
    getDb()
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.id, id), isNull(bookmarks.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 按去重键查收藏（**包含已软删除的**）。
 *
 * 为什么要带上已删除的：唯一约束建在全局，删除后重新收藏同一篇会撞冲突。
 * 只有查出这条已删除的记录，才能给用户「它在收藏夹里（已删除）」这种
 * 能解释清楚的提示，而不是一句「重复」，让人对着一个看不到的记录发懵。
 *
 * @param urlKey 去重键
 * @returns 收藏行；不存在时为 null
 */
export function findByUrlKey(urlKey: string): BookmarkRow | null {
  return (
    getDb().select().from(bookmarks).where(eq(bookmarks.urlKey, urlKey)).limit(1).all()[0] ?? null
  );
}

/**
 * 批量查收藏（供搜索结果补齐展示信息）。
 *
 * @param ids 收藏 id 列表
 * @returns 收藏行列表
 */
export function findManyByIds(ids: readonly string[]): BookmarkRow[] {
  if (ids.length === 0) return [];
  return getDb()
    .select()
    .from(bookmarks)
    .where(
      and(
        isNull(bookmarks.deletedAt),
        sql`${bookmarks.id} IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .all();
}

/**
 * 插入收藏。
 *
 * @param row 收藏行
 */
export function insert(row: BookmarkInsert): void {
  getDb().insert(bookmarks).values(row).run();
}

/**
 * 更新收藏。
 *
 * @param id 收藏 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function update(id: string, patch: Partial<BookmarkInsert>): boolean {
  const result = getDb()
    .update(bookmarks)
    .set(patch)
    .where(and(eq(bookmarks.id, id), isNull(bookmarks.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 软删除收藏。
 *
 * @param id 收藏 id
 * @param now 当前时间
 * @returns 是否确实删到一行
 */
export function softDelete(id: string, now: number): boolean {
  const result = getDb()
    .update(bookmarks)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(bookmarks.id, id), isNull(bookmarks.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 构建列表查询条件。
 *
 * @param query 已校验的查询参数
 * @returns 条件数组
 */
function buildConditions(query: BookmarkListQuery): SQL[] {
  const conditions: SQL[] = [isNull(bookmarks.deletedAt)];

  if (query.categoryId === 'uncategorized') {
    conditions.push(isNull(bookmarks.categoryId));
  } else if (query.categoryId) {
    conditions.push(eq(bookmarks.categoryId, query.categoryId));
  }

  if (query.starred) conditions.push(eq(bookmarks.isStarred, true));

  if (query.q) {
    const keyword = `%${query.q}%`;
    const keywordCondition = or(
      like(bookmarks.title, keyword),
      like(bookmarks.description, keyword),
      like(bookmarks.url, keyword),
    );
    if (keywordCondition) conditions.push(keywordCondition);
  }

  if (query.tagIds) {
    const ids = query.tagIds
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (ids.length > 0) {
      conditions.push(
        sql`${bookmarks.id} IN (
          SELECT bookmark_id FROM bookmark_tags
          WHERE tag_id IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})
        )`,
      );
    }
  }

  return conditions;
}

/**
 * 分页查询收藏列表。
 *
 * @param query 已校验的查询参数
 * @returns 当前页的行与总数
 */
export function list(query: BookmarkListQuery): { rows: BookmarkRow[]; total: number } {
  const where = and(...buildConditions(query));

  const totalRow = getDb().select({ value: count() }).from(bookmarks).where(where).all()[0];
  const total = Number(totalRow?.value ?? 0);

  const direction = sql.raw(query.order === 'desc' ? 'DESC' : 'ASC');
  const field =
    query.sort === 'title'
      ? bookmarks.title
      : query.sort === 'updatedAt'
        ? bookmarks.updatedAt
        : bookmarks.createdAt;

  const rows = getDb()
    .select()
    .from(bookmarks)
    .where(where)
    .orderBy(sql`${field} ${direction}`)
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();

  return { rows, total };
}

/**
 * 覆盖式设置收藏的标签关联。
 *
 * @param bookmarkId 收藏 id
 * @param tagIds 目标标签 id（已过滤为真实存在的）
 */
export function setTags(bookmarkId: string, tagIds: readonly string[]): void {
  const db = getDb();
  db.delete(bookmarkTags).where(eq(bookmarkTags.bookmarkId, bookmarkId)).run();

  if (tagIds.length === 0) return;
  db.insert(bookmarkTags)
    .values(tagIds.map((tagId) => ({ bookmarkId, tagId })))
    .run();
}

/**
 * 批量查多条收藏的标签 id（避免列表页 N+1）。
 *
 * @param bookmarkIds 收藏 id 列表
 * @returns bookmarkId → 标签 id 数组
 */
export function findTagIdsByBookmarkIds(bookmarkIds: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (bookmarkIds.length === 0) return result;

  const rows = getDb()
    .select({ bookmarkId: bookmarkTags.bookmarkId, tagId: bookmarkTags.tagId })
    .from(bookmarkTags)
    .where(
      sql`${bookmarkTags.bookmarkId} IN (${sql.join(
        bookmarkIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .all();

  for (const row of rows) {
    const list = result.get(row.bookmarkId);
    if (list) list.push(row.tagId);
    else result.set(row.bookmarkId, [row.tagId]);
  }

  return result;
}

/**
 * 取全部未删除收藏的索引所需字段（重建全文索引时用）。
 *
 * @returns 收藏的索引源数据
 */
export function listAllForIndex(): Array<{
  id: string;
  title: string;
  description: string;
  domain: string;
  updatedAt: number;
}> {
  return getDb()
    .select({
      id: bookmarks.id,
      title: bookmarks.title,
      description: bookmarks.description,
      domain: bookmarks.domain,
      updatedAt: bookmarks.updatedAt,
    })
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .all();
}

/**
 * 取全部未删除收藏（导出用）。
 *
 * 不分页：导出是「拿走全部」的语义，分页只会让调用方循环翻页。
 * 按分类分组序 + 创建时间排序，让导出的 HTML 里同一分类的条目相邻。
 *
 * @returns 收藏行列表
 */
export function listAllForExport(): BookmarkRow[] {
  return getDb()
    .select()
    .from(bookmarks)
    .where(isNull(bookmarks.deletedAt))
    .orderBy(sql`${bookmarks.categoryId} ASC NULLS FIRST`, sql`${bookmarks.createdAt} ASC`)
    .all();
}
