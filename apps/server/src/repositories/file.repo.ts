import { and, count, eq, inArray, isNotNull, isNull, like, sql, sum, type SQL } from 'drizzle-orm';
import type { FileListQuery, TrashListQuery } from '@workbench/shared';
import { getDb } from '../db';
import { fileFolders, files } from '../db/schema';

/**
 * 文件仓储。
 *
 * 只做存取。**不碰磁盘** —— 落盘属于 `lib/storage.ts` 与服务层的编排，
 * 混在一起会让「数据库回滚」与「文件回滚」的边界变得难以推理。
 */

/** 文件行 */
export type FileRow = typeof files.$inferSelect;

/** 文件写入载荷 */
export type FileInsert = typeof files.$inferInsert;

/** 文件夹行 */
export type FolderRow = typeof fileFolders.$inferSelect;

/* ==================== 文件夹 ==================== */

/**
 * 列出全部文件夹。
 *
 * @returns 按 sortOrder 升序
 */
export function listFolders(): FolderRow[] {
  return getDb()
    .select()
    .from(fileFolders)
    .orderBy(sql`${fileFolders.sortOrder} ASC`, sql`${fileFolders.createdAt} ASC`)
    .all();
}

/**
 * 按 id 查文件夹。
 *
 * @param id 文件夹 id
 * @returns 文件夹行；不存在为 null
 */
export function findFolderById(id: string): FolderRow | null {
  return getDb().select().from(fileFolders).where(eq(fileFolders.id, id)).limit(1).all()[0] ?? null;
}

/**
 * 按名字查文件夹（用于「自动按月归档」时按需创建）。
 *
 * @param name 文件夹名
 * @returns 文件夹行；不存在为 null
 */
export function findFolderByName(name: string): FolderRow | null {
  return (
    getDb().select().from(fileFolders).where(eq(fileFolders.name, name)).limit(1).all()[0] ?? null
  );
}

/**
 * 统计每个文件夹的文件数与总字节数。
 *
 * @returns 文件夹 id → { count, bytes }
 */
export function folderStats(): Map<string, { count: number; bytes: number }> {
  const rows = getDb()
    .select({ folderId: files.folderId, value: count(), bytes: sum(files.size) })
    .from(files)
    .where(isNull(files.deletedAt))
    .groupBy(files.folderId)
    .all();

  const result = new Map<string, { count: number; bytes: number }>();
  for (const row of rows) {
    if (row.folderId) {
      result.set(row.folderId, { count: Number(row.value), bytes: Number(row.bytes ?? 0) });
    }
  }
  return result;
}

/**
 * 插入文件夹。
 *
 * @param row 文件夹行
 */
export function insertFolder(row: FolderRow): void {
  getDb().insert(fileFolders).values(row).run();
}

/**
 * 更新文件夹。
 *
 * @param id 文件夹 id
 * @param patch 待更新字段
 * @returns 是否确实改到一行
 */
export function updateFolder(id: string, patch: Partial<FolderRow>): boolean {
  const result = getDb().update(fileFolders).set(patch).where(eq(fileFolders.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 删除文件夹（其下文件由外键置空 `folder_id`，归入根目录）。
 *
 * @param id 文件夹 id
 * @returns 是否确实删掉一行
 */
export function removeFolder(id: string): boolean {
  const result = getDb().delete(fileFolders).where(eq(fileFolders.id, id)).run();
  return Number(result.changes) > 0;
}

/* ==================== 文件 ==================== */

/**
 * 按 id 查未删除的文件。
 *
 * @param id 文件 id
 * @returns 文件行；不存在或已软删返回 null
 */
export function findById(id: string): FileRow | null {
  return (
    getDb()
      .select()
      .from(files)
      .where(and(eq(files.id, id), isNull(files.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 按校验和查文件（**包含已软删除的**）。
 *
 * 用途一：秒传去重。用途二：把回收站里的同内容文件**恢复**回来 ——
 * 与收藏不同，文件的字节还在磁盘上，用户重新上传的意图很明确，
 * 这时报错让他先去回收站找，体验上说不过去。
 *
 * @param checksum sha256
 * @returns 文件行；不存在为 null
 */
export function findByChecksum(checksum: string): FileRow | null {
  return getDb().select().from(files).where(eq(files.checksum, checksum)).limit(1).all()[0] ?? null;
}

/**
 * 插入文件。
 *
 * @param row 文件行
 */
export function insert(row: FileInsert): void {
  getDb().insert(files).values(row).run();
}

/**
 * 更新文件。
 *
 * @param id 文件 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function update(id: string, patch: Partial<FileInsert>): boolean {
  const result = getDb()
    .update(files)
    .set(patch)
    .where(and(eq(files.id, id), isNull(files.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 恢复一个已软删的文件（把 `deletedAt` 置回 null）。
 *
 * 单独一个函数而不是复用 `update()`：后者带 `deletedAt IS NULL` 条件，
 * 对已删除的行永远改不到，而恢复恰恰是要改已删除的行。
 *
 * @param id 文件 id
 * @param patch 同时要更新的字段
 * @returns 是否确实恢复了一行
 */
export function restore(id: string, patch: Partial<FileInsert>): boolean {
  const result = getDb()
    .update(files)
    .set({ ...patch, deletedAt: null })
    .where(eq(files.id, id))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 软删除文件。
 *
 * 物理文件保留 7 天（回收站语义），由 `pnpm gc:files` 清理。
 *
 * @param id 文件 id
 * @param now 当前时间
 * @returns 是否确实删到一行
 */
export function softDelete(id: string, now: number): boolean {
  const result = getDb()
    .update(files)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(files.id, id), isNull(files.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 列出已超过保留期的软删文件（供 gc 清理）。
 *
 * @param before 时间阈值（删除时间早于此值的会被返回）
 * @returns 文件行列表
 */
export function listExpired(before: number): FileRow[] {
  return getDb()
    .select()
    .from(files)
    .where(and(isNotNull(files.deletedAt), sql`${files.deletedAt} < ${before}`))
    .all();
}

/**
 * 列出数据库中所有仍在引用的存储路径（gc 判断孤儿文件用）。
 *
 * **包含已软删的**：软删的文件在保留期内仍需保留磁盘文件，
 * 只有超过保留期被 gc 删掉记录后才算孤儿。
 *
 * @returns 存储路径集合
 */
export function allStoragePaths(): Set<string> {
  const rows = getDb().select({ storagePath: files.storagePath }).from(files).all();
  return new Set(rows.map((row) => row.storagePath));
}

/**
 * 物理删除记录（gc 在删掉磁盘文件后调用）。
 *
 * @param ids 文件 id 列表
 * @returns 删除行数
 */
export function hardDelete(ids: readonly string[]): number {
  if (ids.length === 0) return 0;
  const result = getDb()
    .delete(files)
    .where(inArray(files.id, [...ids]))
    .run();
  return Number(result.changes);
}

/**
 * 构建列表查询条件。
 *
 * @param query 查询参数
 * @returns 条件数组
 */
function buildConditions(query: FileListQuery): SQL[] {
  const conditions: SQL[] = [isNull(files.deletedAt)];

  if (query.folderId === 'root') {
    conditions.push(isNull(files.folderId));
  } else if (query.folderId) {
    conditions.push(eq(files.folderId, query.folderId));
  }

  if (query.starred) conditions.push(eq(files.isStarred, true));

  if (query.ext) {
    const list = query.ext
      .split(',')
      .map((item) => item.trim().toLowerCase().replace(/^\./, ''))
      .filter(Boolean);
    if (list.length > 0) conditions.push(inArray(files.ext, list));
  }

  if (query.q) conditions.push(like(files.name, `%${query.q}%`));

  return conditions;
}

/**
 * 分页查询文件列表。
 *
 * @param query 查询参数
 * @returns 当前页的行与总数
 */
export function list(query: FileListQuery): { rows: FileRow[]; total: number } {
  const where = and(...buildConditions(query));

  const totalRow = getDb().select({ value: count() }).from(files).where(where).all()[0];
  const total = Number(totalRow?.value ?? 0);

  const direction = sql.raw(query.order === 'desc' ? 'DESC' : 'ASC');
  const field =
    query.sort === 'name'
      ? files.name
      : query.sort === 'size'
        ? files.size
        : query.sort === 'updatedAt'
          ? files.updatedAt
          : files.createdAt;

  const rows = getDb()
    .select()
    .from(files)
    .where(where)
    .orderBy(sql`${field} ${direction}`)
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();

  return { rows, total };
}

/**
 * 批量查文件（供搜索结果补齐展示信息）。
 *
 * @param ids 文件 id 列表
 * @returns 文件行列表
 */
export function findManyByIds(ids: readonly string[]): FileRow[] {
  if (ids.length === 0) return [];
  return getDb()
    .select()
    .from(files)
    .where(and(isNull(files.deletedAt), inArray(files.id, [...ids])))
    .all();
}

/**
 * 取全部未删除文件的索引所需字段（重建全文索引时用）。
 *
 * @returns 文件的索引源数据
 */
export function listAllForIndex(): Array<{
  id: string;
  name: string;
  ext: string | null;
  updatedAt: number;
}> {
  return getDb()
    .select({ id: files.id, name: files.name, ext: files.ext, updatedAt: files.updatedAt })
    .from(files)
    .where(isNull(files.deletedAt))
    .all();
}

/**
 * 存储占用统计（按扩展名聚合）。
 *
 * @returns 每个扩展名的字节数与文件数
 */
export function usageByExt(): Array<{ ext: string | null; bytes: number; count: number }> {
  return getDb()
    .select({ ext: files.ext, bytes: sum(files.size), count: count() })
    .from(files)
    .where(isNull(files.deletedAt))
    .groupBy(files.ext)
    .all()
    .map((row) => ({ ext: row.ext, bytes: Number(row.bytes ?? 0), count: Number(row.count) }));
}

/**
 * 回收站中的文件数。
 *
 * @returns 已软删但未清理的文件数
 */
export function trashedCount(): number {
  const row = getDb()
    .select({ value: count() })
    .from(files)
    .where(isNotNull(files.deletedAt))
    .all()[0];
  return Number(row?.value ?? 0);
}

/* ==================== 回收站 ==================== */

/**
 * 按 id 查一个已软删的文件。
 *
 * 与 `findById` 相反：只匹配 `deletedAt` 非空的行。
 * 恢复与彻底删除都只该作用于回收站里的东西，
 * 对未删除的文件调这两个操作应当报「不存在」而不是静默成功。
 *
 * @param id 文件 id
 * @returns 文件行；不存在或未删除返回 null
 */
export function findTrashedById(id: string): FileRow | null {
  return (
    getDb()
      .select()
      .from(files)
      .where(and(eq(files.id, id), isNotNull(files.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 分页列出回收站中的文件（按删除时间倒序，最近删的在前）。
 *
 * @param query 查询参数（分页 + 文件名模糊搜索）
 * @returns 当前页的行与总数
 */
export function listTrashed(query: TrashListQuery): { rows: FileRow[]; total: number } {
  const conditions: SQL[] = [isNotNull(files.deletedAt)];
  if (query.q) conditions.push(like(files.name, `%${query.q}%`));
  const where = and(...conditions);

  const totalRow = getDb().select({ value: count() }).from(files).where(where).all()[0];
  const total = Number(totalRow?.value ?? 0);

  const rows = getDb()
    .select()
    .from(files)
    .where(where)
    .orderBy(sql`${files.deletedAt} DESC`)
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();

  return { rows, total };
}

/**
 * 列出回收站中的全部文件（清空回收站用）。
 *
 * @returns 文件行列表（按删除时间倒序）
 */
export function listAllTrashed(): FileRow[] {
  return getDb()
    .select()
    .from(files)
    .where(isNotNull(files.deletedAt))
    .orderBy(sql`${files.deletedAt} DESC`)
    .all();
}
