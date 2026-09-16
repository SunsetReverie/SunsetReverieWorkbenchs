import { and, count, eq, gte, isNull, like, lt, or, sql, type SQL } from 'drizzle-orm';
import type { NoteListQuery } from '@workbench/shared';
import { getDb } from '../db';
import { noteFolders, noteTags, notes } from '../db/schema';

/**
 * 笔记仓储（笔记与文件夹同属一个聚合，放在一起）。
 *
 * 与待办仓储同样的边界：只做存取，不判断业务语义，不抛业务异常。
 */

/** 笔记行 */
export type NoteRow = typeof notes.$inferSelect;

/** 笔记写入载荷 */
export type NoteInsert = typeof notes.$inferInsert;

/**
 * 列表行：**显式不含正文**。
 *
 * 用独立类型而不是给 `NoteRow` 加可选字段：列表一次拉几十条，
 * 正文可能有几十 KB，带上就是几 MB 的无谓传输。
 * 类型上直接去掉 `contentMd`，调用方想用也用不了 —— 比写注释可靠。
 */
export type NoteListRow = Omit<NoteRow, 'contentMd'>;

/** 文件夹行 */
export type FolderRow = typeof noteFolders.$inferSelect;

/* ==================== 文件夹 ==================== */

/**
 * 列出全部文件夹。
 *
 * @returns 按 sortOrder 升序
 */
export function listFolders(): FolderRow[] {
  return getDb()
    .select()
    .from(noteFolders)
    .orderBy(sql`${noteFolders.sortOrder} ASC`, sql`${noteFolders.createdAt} ASC`)
    .all();
}

/**
 * 按 id 查文件夹。
 *
 * @param id 文件夹 id
 * @returns 文件夹行；不存在时为 null
 */
export function findFolderById(id: string): FolderRow | null {
  return getDb().select().from(noteFolders).where(eq(noteFolders.id, id)).limit(1).all()[0] ?? null;
}

/**
 * 文件夹 → 笔记数量（一次查完，避免每个文件夹查一次）。
 *
 * @returns 文件夹 id → 笔记数
 */
export function countNotesByFolder(): Map<string, number> {
  const rows = getDb()
    .select({ folderId: notes.folderId, value: count() })
    .from(notes)
    .where(isNull(notes.deletedAt))
    .groupBy(notes.folderId)
    .all();

  const result = new Map<string, number>();
  for (const row of rows) {
    // folderId 为 null 的是「未归类」，由调用方单独处理
    if (row.folderId) result.set(row.folderId, Number(row.value));
  }
  return result;
}

/**
 * 统计未归类的笔记数（侧栏的「未归类」入口要用）。
 *
 * @returns 未归类且未删除的笔记数
 */
export function countUnfiledNotes(): number {
  const row = getDb()
    .select({ value: count() })
    .from(notes)
    .where(and(isNull(notes.deletedAt), isNull(notes.folderId)))
    .all()[0];
  return Number(row?.value ?? 0);
}

/**
 * 插入文件夹。
 *
 * @param row 文件夹行
 */
export function insertFolder(row: FolderRow): void {
  getDb().insert(noteFolders).values(row).run();
}

/**
 * 更新文件夹。
 *
 * @param id 文件夹 id
 * @param patch 待更新字段
 * @returns 是否确实改到一行
 */
export function updateFolder(
  id: string,
  patch: Partial<Pick<FolderRow, 'name' | 'parentId' | 'sortOrder' | 'updatedAt'>>,
): boolean {
  const result = getDb().update(noteFolders).set(patch).where(eq(noteFolders.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 删除文件夹。
 *
 * ⚠️ 关联笔记的 `folder_id` 由外键 `ON DELETE SET NULL` 置空，
 * **不会删除笔记** —— 文件夹是组织手段，笔记是内容。
 *
 * @param id 文件夹 id
 * @returns 是否确实删掉一行
 */
export function removeFolder(id: string): boolean {
  const result = getDb().delete(noteFolders).where(eq(noteFolders.id, id)).run();
  return Number(result.changes) > 0;
}

/* ==================== 笔记 ==================== */

/**
 * 按 id 查未删除的笔记（含正文）。
 *
 * @param id 笔记 id
 * @returns 笔记行；不存在或已软删时为 null
 */
export function findById(id: string): NoteRow | null {
  return (
    getDb()
      .select()
      .from(notes)
      .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 批量查笔记（供搜索结果补齐展示信息）。
 *
 * @param ids 笔记 id 列表
 * @returns 笔记行列表
 */
export function findManyByIds(ids: readonly string[]): NoteRow[] {
  if (ids.length === 0) return [];
  return getDb()
    .select()
    .from(notes)
    .where(
      and(
        isNull(notes.deletedAt),
        sql`${notes.id} IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .all();
}

/**
 * 插入笔记。
 *
 * @param row 笔记行
 */
export function insert(row: NoteInsert): void {
  getDb().insert(notes).values(row).run();
}

/**
 * 更新笔记。
 *
 * @param id 笔记 id
 * @param patch 待更新字段
 * @param expectedUpdatedAt 乐观锁：仅当库中 updatedAt 相等时才更新
 * @returns 是否确实更新了一行
 */
export function update(
  id: string,
  patch: Partial<NoteInsert>,
  expectedUpdatedAt?: number,
): boolean {
  const conditions: SQL[] = [eq(notes.id, id), isNull(notes.deletedAt)];
  if (expectedUpdatedAt !== undefined) conditions.push(eq(notes.updatedAt, expectedUpdatedAt));

  const result = getDb()
    .update(notes)
    .set(patch)
    .where(and(...conditions))
    .run();

  return Number(result.changes) > 0;
}

/**
 * 软删除笔记。
 *
 * @param id 笔记 id
 * @param now 当前时间
 * @returns 是否确实删到一行
 */
export function softDelete(id: string, now: number): boolean {
  const result = getDb()
    .update(notes)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(notes.id, id), isNull(notes.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 构建列表查询条件。
 *
 * @param query 已校验的查询参数
 * @returns 条件数组
 */
function buildConditions(query: NoteListQuery): SQL[] {
  const conditions: SQL[] = [isNull(notes.deletedAt)];

  if (query.folderId === 'root') {
    // 「未归类」：查询串里无法区分「没传」与「传了空」，因此用 root 这个哨兵值
    conditions.push(isNull(notes.folderId));
  } else if (query.folderId) {
    conditions.push(eq(notes.folderId, query.folderId));
  }

  if (query.pinned) conditions.push(eq(notes.isPinned, true));

  if (query.q) {
    const keyword = `%${query.q}%`;
    const keywordCondition = or(like(notes.title, keyword), like(notes.contentMd, keyword));
    if (keywordCondition) conditions.push(keywordCondition);
  }

  if (query.tagIds) {
    const ids = query.tagIds
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (ids.length > 0) {
      conditions.push(
        sql`${notes.id} IN (
          SELECT note_id FROM note_tags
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
 * 构建排序子句。
 *
 * 置顶笔记**始终排在最前**：这是「置顶」的全部意义，
 * 它不应该因为用户换了排序字段就掉回普通列表里。
 *
 * @param sort 排序字段
 * @param order 方向
 * @returns 排序表达式
 */
function buildOrderBy(sort: NoteListQuery['sort'], order: 'asc' | 'desc'): SQL[] {
  const direction = sql.raw(order === 'desc' ? 'DESC' : 'ASC');
  const field =
    sort === 'title' ? notes.title : sort === 'createdAt' ? notes.createdAt : notes.updatedAt;

  return [
    sql`${notes.isPinned} DESC`,
    // 置顶内部按置顶时间倒序，避免置顶多条后顺序抖动
    sql`${notes.pinnedAt} DESC NULLS LAST`,
    sql`${field} ${direction}`,
  ];
}

/**
 * 分页查询笔记列表（**不返回正文**）。
 *
 * @param query 已校验的查询参数
 * @returns 当前页的行与总数
 */
export function list(query: NoteListQuery): { rows: NoteListRow[]; total: number } {
  const where = and(...buildConditions(query));

  const totalRow = getDb().select({ value: count() }).from(notes).where(where).all()[0];
  const total = Number(totalRow?.value ?? 0);

  const rows = getDb()
    .select({
      // 显式列出需要的列，**刻意不含 contentMd**（见 NoteListRow 的说明）
      id: notes.id,
      title: notes.title,
      folderId: notes.folderId,
      excerpt: notes.excerpt,
      wordCount: notes.wordCount,
      isPinned: notes.isPinned,
      pinnedAt: notes.pinnedAt,
      createdAt: notes.createdAt,
      updatedAt: notes.updatedAt,
      deletedAt: notes.deletedAt,
    })
    .from(notes)
    .where(where)
    .orderBy(...buildOrderBy(query.sort, query.order))
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();

  return { rows, total };
}

/**
 * 取全部未删除笔记的索引所需字段（重建全文索引时用）。
 *
 * 单独一个函数而不是复用 `list()`：重建要**全量**（不分页、不看筛选），
 * 且只需要索引字段。混用会让分页参数成为隐患。
 *
 * @returns 笔记的索引源数据
 */
export function listAllForIndex(): Array<{
  id: string;
  title: string;
  contentMd: string;
  updatedAt: number;
}> {
  return getDb()
    .select({
      id: notes.id,
      title: notes.title,
      contentMd: notes.contentMd,
      updatedAt: notes.updatedAt,
    })
    .from(notes)
    .where(isNull(notes.deletedAt))
    .all();
}

/**
 * 取某个时间段内创建的笔记（只取时间字段）。
 *
 * 返回**逐条的时间**而不是一个计数：看板既要「区间总数」（概览卡片），
 * 也要「按天的数量」（CSV 明细与热力图旁的对照），
 * 而两次查询之间可能有新笔记写入，两个数字就会对不上。
 * 一次取回、本地聚合，是这里唯一能保证自洽的做法。
 *
 * @param from 起始时间（含）
 * @param to 结束时间（不含）
 * @returns 创建时间与标题
 */
export function listCreatedInRange(
  from: number,
  to: number,
): Array<{ createdAt: number; title: string }> {
  return getDb()
    .select({ createdAt: notes.createdAt, title: notes.title })
    .from(notes)
    .where(and(isNull(notes.deletedAt), gte(notes.createdAt, from), lt(notes.createdAt, to)))
    .all();
}

/**
 * 覆盖式设置笔记的标签关联。
 *
 * @param noteId 笔记 id
 * @param tagIds 目标标签 id（已过滤为真实存在的）
 */
export function setTags(noteId: string, tagIds: readonly string[]): void {
  const db = getDb();
  db.delete(noteTags).where(eq(noteTags.noteId, noteId)).run();

  if (tagIds.length === 0) return;
  db.insert(noteTags)
    .values(tagIds.map((tagId) => ({ noteId, tagId })))
    .run();
}

/**
 * 批量查多条笔记的标签 id（避免列表页 N+1）。
 *
 * @param noteIds 笔记 id 列表
 * @returns noteId → 标签 id 数组
 */
export function findTagIdsByNoteIds(noteIds: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (noteIds.length === 0) return result;

  const rows = getDb()
    .select({ noteId: noteTags.noteId, tagId: noteTags.tagId })
    .from(noteTags)
    .where(
      sql`${noteTags.noteId} IN (${sql.join(
        noteIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .all();

  for (const row of rows) {
    const list = result.get(row.noteId);
    if (list) list.push(row.tagId);
    else result.set(row.noteId, [row.tagId]);
  }

  return result;
}
