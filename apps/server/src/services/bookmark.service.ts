import { normalizeUrl } from '@workbench/core';
import {
  ERROR_CODES,
  type Bookmark,
  type BookmarkCategoryWithCount,
  type BookmarkListQuery,
  type BookmarkMeta,
  type BookmarksExport,
  type CreateBookmarkInput,
  type CreateCategoryInput,
  type ImportBookmarksInput,
  type ImportBookmarksResult,
  type Paginated,
  type UpdateBookmarkInput,
  type UpdateCategoryInput,
} from '@workbench/shared';
import { AppError, errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as bookmarkRepo from '../repositories/bookmark.repo';
import * as tagRepo from '../repositories/tag.repo';
import { fetchPageMeta } from './metadata.service';
import { indexEntity, unindexEntity } from './search.service';

/**
 * 收藏服务。
 *
 * 与其它模块一致：可计算的纯逻辑在 `packages/core`，本层负责编排 IO 与抛业务异常。
 * 本模块特有的两件事：
 * - **地址规范化**（去重键的生成）；
 * - **元数据抓取**（唯一会发起外部请求的地方，失败不阻塞创建）。
 */

/**
 * 收藏行 → DTO。
 *
 * @param row 收藏行
 * @param tagIds 关联标签 id
 * @returns 对外的收藏对象
 */
function toDto(row: bookmarkRepo.BookmarkRow, tagIds: readonly string[]): Bookmark {
  return {
    id: row.id,
    url: row.url,
    domain: row.domain,
    title: row.title,
    description: row.description,
    faviconUrl: row.faviconUrl,
    categoryId: row.categoryId,
    isStarred: row.isStarred,
    // meta_status 在库里是自由文本，对外收窄为枚举；非法值按 none 处理
    metaStatus: row.metaStatus === 'ok' || row.metaStatus === 'failed' ? row.metaStatus : 'none',
    tagIds: [...tagIds],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 批量转 DTO（一次性补齐标签，避免 N+1）。
 *
 * @param rows 收藏行列表
 * @returns DTO 列表
 */
function toDtoList(rows: bookmarkRepo.BookmarkRow[]): Bookmark[] {
  const tagMap = bookmarkRepo.findTagIdsByBookmarkIds(rows.map((row) => row.id));
  return rows.map((row) => toDto(row, tagMap.get(row.id) ?? []));
}

/**
 * 读取单条收藏。
 *
 * @param id 收藏 id
 * @returns 收藏对象
 * @throws AppError(NOT_FOUND) 收藏不存在
 */
function readBookmark(id: string): Bookmark {
  const row = bookmarkRepo.findById(id);
  if (!row) throw errors.notFound('收藏');
  return toDto(row, bookmarkRepo.findTagIdsByBookmarkIds([id]).get(id) ?? []);
}

/**
 * 过滤出真实存在的标签 id。
 *
 * @param tagIds 候选标签 id
 * @returns 真实存在的 id
 */
function normalizeTagIds(tagIds: readonly string[] | undefined): string[] {
  if (!tagIds || tagIds.length === 0) return [];
  // scope 条件同时挡住跨域引用：把待办/笔记标签挂到收藏上会被静默剔除
  return tagRepo.filterExistingIds('bookmark', [...new Set(tagIds)]);
}

/**
 * 规范化用户输入的地址。
 *
 * @param raw 原始地址
 * @returns 规范化结果
 * @throws AppError(VALIDATION_FAILED) 地址非法或协议不支持
 */
function normalizeOrThrow(raw: string): { url: string; urlKey: string; domain: string } {
  const parsed = normalizeUrl(raw);
  if (!parsed.ok) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      parsed.reason === 'protocol' ? '只支持 http 与 https 地址' : '地址格式不正确',
    );
  }
  return parsed.value;
}

/**
 * 分页查询收藏列表。
 *
 * @param query 已校验的查询参数
 * @returns 分页结果
 */
export function listBookmarks(query: BookmarkListQuery): Paginated<Bookmark> {
  const { rows, total } = bookmarkRepo.list(query);
  return { list: toDtoList(rows), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 查单条收藏。
 *
 * @param id 收藏 id
 * @returns 收藏对象
 */
export function getBookmark(id: string): Bookmark {
  return readBookmark(id);
}

/**
 * 创建收藏。
 *
 * @param input 创建入参
 * @returns 新建的收藏
 * @throws AppError(CONFLICT) 该地址已收藏
 */
export async function createBookmark(input: CreateBookmarkInput): Promise<Bookmark> {
  const normalized = normalizeOrThrow(input.url);

  const existing = bookmarkRepo.findByUrlKey(normalized.urlKey);
  if (existing) {
    // 已软删的记录也占着唯一键：必须给出能解释清楚的提示，
    // 否则用户会对着一个「收藏夹里看不见」的记录反复失败
    const hint = existing.deletedAt
      ? '这个地址曾在收藏夹中（已删除），请先恢复或使用其它地址'
      : '这个地址已经在收藏夹中了';
    throw new AppError(ERROR_CODES.CONFLICT, hint);
  }

  const now = Date.now();
  const id = ulid(now);

  /** 元数据抓取结果；默认不抓（避免调用方没要求也发外部请求） */
  let meta: BookmarkMeta | null = null;
  let metaStatus = 'none';

  if (input.fetchMeta === true) {
    try {
      meta = await fetchPageMeta(normalized.url);
      metaStatus = 'ok';
    } catch {
      // ⚠️ 抓取失败**不能**让创建失败：用户手填的标题同样有效，
      // 而且「站点挂了」不是用户的错。失败只记状态，由界面提示
      metaStatus = 'failed';
    }
  }

  const tagIds = normalizeTagIds(input.tagIds);

  bookmarkRepo.insert({
    id,
    url: normalized.url,
    urlKey: normalized.urlKey,
    domain: meta?.domain ?? normalized.domain,
    title: input.title?.trim() || meta?.title || '',
    description: input.description?.trim() || meta?.description || '',
    faviconUrl: meta?.faviconUrl ?? null,
    categoryId: input.categoryId ?? null,
    isStarred: false,
    metaStatus,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });

  if (tagIds.length > 0) bookmarkRepo.setTags(id, tagIds);

  const created = bookmarkRepo.findById(id);
  if (!created) throw new AppError(ERROR_CODES.DATABASE_ERROR, '创建收藏失败，请重试');

  indexBookmark(created);
  return toDto(created, tagIds);
}

/**
 * 更新收藏。
 *
 * @param id 收藏 id
 * @param input 更新入参
 * @returns 更新后的收藏
 * @throws AppError(NOT_FOUND) 收藏不存在
 * @throws AppError(CONFLICT) 改成了另一个已收藏的地址
 */
export function updateBookmark(id: string, input: UpdateBookmarkInput): Bookmark {
  const existing = bookmarkRepo.findById(id);
  if (!existing) throw errors.notFound('收藏');

  const patch: Partial<bookmarkRepo.BookmarkInsert> = { updatedAt: Date.now() };

  if (input.url !== undefined) {
    const normalized = normalizeOrThrow(input.url);
    // 只在与当前不同时才查重：否则「保存时不改地址」会撞到自己
    if (normalized.urlKey !== existing.urlKey) {
      const conflict = bookmarkRepo.findByUrlKey(normalized.urlKey);
      if (conflict) throw new AppError(ERROR_CODES.CONFLICT, '这个地址已经在收藏夹中了');
    }
    patch.url = normalized.url;
    patch.urlKey = normalized.urlKey;
    patch.domain = normalized.domain;
  }

  if (input.title !== undefined) patch.title = input.title;
  if (input.description !== undefined) patch.description = input.description;
  if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
  if (input.isStarred !== undefined) patch.isStarred = input.isStarred;

  bookmarkRepo.update(id, patch);

  if (input.tagIds !== undefined) bookmarkRepo.setTags(id, normalizeTagIds(input.tagIds));

  const saved = bookmarkRepo.findById(id);
  if (!saved) throw errors.notFound('收藏');

  indexBookmark(saved);
  return toDto(saved, bookmarkRepo.findTagIdsByBookmarkIds([id]).get(id) ?? []);
}

/**
 * 星标切换。
 *
 * @param id 收藏 id
 * @returns 更新后的收藏
 */
export function toggleStar(id: string): Bookmark {
  const existing = bookmarkRepo.findById(id);
  if (!existing) throw errors.notFound('收藏');
  return updateBookmark(id, { isStarred: !existing.isStarred });
}

/**
 * 软删除收藏。
 *
 * @param id 收藏 id
 * @throws AppError(NOT_FOUND) 收藏不存在
 */
export function deleteBookmark(id: string): void {
  if (!bookmarkRepo.softDelete(id, Date.now())) throw errors.notFound('收藏');
  unindexEntity('bookmark', id);
}

/**
 * 预抓取元数据（不落库），供「新建收藏」表单预填。
 *
 * @param url 目标地址
 * @returns 抓取到的元数据
 */
export async function previewMeta(url: string): Promise<BookmarkMeta> {
  return fetchPageMeta(url);
}

/**
 * 刷新某条收藏的元数据并写库（用于修正失效信息）。
 *
 * @param id 收藏 id
 * @returns 更新后的收藏
 * @throws AppError(NOT_FOUND) 收藏不存在
 * @throws AppError(FETCH_META_FAILED) 抓取失败
 */
export async function refreshMeta(id: string): Promise<Bookmark> {
  const existing = bookmarkRepo.findById(id);
  if (!existing) throw errors.notFound('收藏');

  // 这个接口是用户**主动**要求刷新的，因此抓取失败要如实报错，
  // 而不是像创建时那样静默降级
  const meta = await fetchPageMeta(existing.url);

  bookmarkRepo.update(id, {
    title: meta.title || existing.title,
    description: meta.description || existing.description,
    faviconUrl: meta.faviconUrl,
    metaStatus: 'ok',
    updatedAt: Date.now(),
  });

  const saved = bookmarkRepo.findById(id);
  if (!saved) throw errors.notFound('收藏');

  indexBookmark(saved);
  return toDto(saved, bookmarkRepo.findTagIdsByBookmarkIds([id]).get(id) ?? []);
}

/**
 * 写入全文索引。
 *
 * 统一走这里而不是各处散调 `indexEntity`：收藏的索引内容是
 * 「标题 + 描述 + 域名」，漏掉域名会让「搜 vuejs.org」搜不到东西。
 *
 * @param row 收藏行
 */
function indexBookmark(row: bookmarkRepo.BookmarkRow): void {
  indexEntity('bookmark', row.id, row.title, `${row.description} ${row.domain}`, row.updatedAt);
}

/* ==================== 批量导入 / 导出 ==================== */

/**
 * HTML 文本转义（导出书签 HTML 时用）。
 *
 * @param text 原始文本
 * @returns 转义后的文本
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 批量导入书签（浏览器书签 HTML 的解析结果）。
 *
 * 刻意**不抓元数据**：一次导入可能带进几十上百条，逐条发外部请求
 * 既慢又容易触发目标站点的反爬。标题用书签条目自带的文本，
 * 元数据留给用户之后对单条「刷新」。
 *
 * 单条失败（非法 / 重复）只计数跳过，**不让整批失败** ——
 * 导入是批处理语义，用户关心的是「进来了多少」，不是「第 37 条为什么报错」。
 *
 * @param input 导入入参
 * @returns 导入统计
 */
export function importBookmarks(input: ImportBookmarksInput): ImportBookmarksResult {
  let imported = 0;
  let duplicates = 0;
  let invalid = 0;
  let categoriesCreated = 0;

  // 文件夹名 → 分类 id 的缓存：同名文件夹（忽略大小写）只建一次分类
  const folderCategoryIds = new Map<string, string>();
  // 新建分类的排序号：从现有分类数起步递增，避免循环里反复全表数数
  let nextSortOrder = bookmarkRepo.listCategories().length;

  /**
   * 取（或创建）文件夹对应的分类。
   *
   * @param name 文件夹名
   * @returns 分类 id
   */
  const ensureCategory = (name: string): string => {
    const key = name.toLowerCase();
    const cached = folderCategoryIds.get(key);
    if (cached) return cached;

    const existing = bookmarkRepo.findCategoryByName(name);
    if (existing) {
      folderCategoryIds.set(key, existing.id);
      return existing.id;
    }

    const now = Date.now();
    const row: bookmarkRepo.CategoryRow = {
      id: ulid(now),
      name,
      sortOrder: nextSortOrder++,
      createdAt: now,
    };
    bookmarkRepo.insertCategory(row);
    folderCategoryIds.set(key, row.id);
    categoriesCreated++;
    return row.id;
  };

  for (const item of input.items) {
    const parsed = normalizeUrl(item.url);
    if (!parsed.ok) {
      invalid++;
      continue;
    }

    // 与单条创建同规则：已软删的记录也占着唯一键，一并算重复
    if (bookmarkRepo.findByUrlKey(parsed.value.urlKey)) {
      duplicates++;
      continue;
    }

    // 归类优先级：文件夹（开启 folderAsCategory 时）> 指定分类 > 未分类
    let categoryId: string | null = input.categoryId ?? null;
    if (input.folderAsCategory && item.folder) categoryId = ensureCategory(item.folder);

    const now = Date.now();
    const id = ulid(now);
    const title = item.title ?? '';

    bookmarkRepo.insert({
      id,
      url: parsed.value.url,
      urlKey: parsed.value.urlKey,
      domain: parsed.value.domain,
      title,
      description: '',
      faviconUrl: null,
      categoryId,
      isStarred: false,
      metaStatus: 'none',
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    indexEntity('bookmark', id, title, parsed.value.domain, now);
    imported++;
  }

  return { imported, duplicates, invalid, categoriesCreated };
}

/**
 * 导出全部收藏为 Netscape 书签 HTML。
 *
 * 选这个格式而不是 JSON：它是浏览器书签的通用交换格式，
 * Chrome / Firefox / Edge 都能直接导入 —— 导出的书签立刻可用，
 * 也能再导回本应用（导入解析的就是这个格式）。
 *
 * 分类映射为文件夹；未分类（或分类已被删除）的条目直接放顶层。
 *
 * @returns HTML 全文与条数
 */
export function exportBookmarks(): BookmarksExport {
  const rows = bookmarkRepo.listAllForExport();
  const categoryNames = new Map(
    bookmarkRepo.listCategories().map((row) => [row.id, row.name] as const),
  );

  // listAllForExport 已按 categoryId 排序，相邻的同分类行合并成一个文件夹段
  const groups: Array<{ name: string | null; items: typeof rows }> = [];
  for (const row of rows) {
    const name = row.categoryId ? (categoryNames.get(row.categoryId) ?? null) : null;
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.items.push(row);
    else groups.push({ name, items: [row] });
  }

  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- This is an automatically generated file. -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];

  for (const group of groups) {
    if (group.name) {
      lines.push(`    <DT><H3>${escapeHtml(group.name)}</H3>`);
      lines.push('    <DL><p>');
    }
    for (const row of group.items) {
      // ADD_DATE 用 Unix 秒（Netscape 格式约定），毫秒要除回去
      const addDate = Math.floor(row.createdAt / 1000);
      const title = escapeHtml(row.title || row.domain);
      lines.push(`        <DT><A HREF="${escapeHtml(row.url)}" ADD_DATE="${addDate}">${title}</A>`);
    }
    if (group.name) lines.push('    </DL><p>');
  }

  lines.push('</DL><p>');

  return { content: `${lines.join('\n')}\n`, count: rows.length };
}

/* ==================== 分类 ==================== */

/**
 * 列出分类（含收藏数量）。
 *
 * @returns 分类列表
 */
export function listCategories(): BookmarkCategoryWithCount[] {
  const counts = bookmarkRepo.countByCategory();
  return bookmarkRepo.listCategories().map((row) => ({
    id: row.id,
    name: row.name,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    bookmarkCount: counts.get(row.id) ?? 0,
  }));
}

/**
 * 创建分类。
 *
 * @param input 创建入参
 * @returns 新建的分类
 * @throws AppError(CONFLICT) 同名分类已存在
 */
export function createCategory(input: CreateCategoryInput): BookmarkCategoryWithCount {
  const duplicated = bookmarkRepo
    .listCategories()
    .some((row) => row.name.toLowerCase() === input.name.toLowerCase());
  if (duplicated) throw new AppError(ERROR_CODES.CONFLICT, '同名分类已存在');

  const now = Date.now();
  const row: bookmarkRepo.CategoryRow = {
    id: ulid(now),
    name: input.name,
    sortOrder: bookmarkRepo.listCategories().length,
    createdAt: now,
  };

  bookmarkRepo.insertCategory(row);
  return { ...row, bookmarkCount: 0 };
}

/**
 * 更新分类。
 *
 * @param id 分类 id
 * @param input 更新入参
 * @returns 更新后的分类
 * @throws AppError(NOT_FOUND) 分类不存在
 */
export function updateCategory(id: string, input: UpdateCategoryInput): BookmarkCategoryWithCount {
  const existing = bookmarkRepo.findCategoryById(id);
  if (!existing) throw errors.notFound('分类');

  const patch: Partial<bookmarkRepo.CategoryRow> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;

  bookmarkRepo.updateCategory(id, patch);

  const updated = bookmarkRepo.findCategoryById(id);
  if (!updated) throw errors.notFound('分类');

  return { ...updated, bookmarkCount: bookmarkRepo.countByCategory().get(id) ?? 0 };
}

/**
 * 删除分类。
 *
 * 其下收藏归入未分类（外键置空），**不删除收藏**。
 *
 * @param id 分类 id
 * @throws AppError(NOT_FOUND) 分类不存在
 */
export function deleteCategory(id: string): void {
  if (!bookmarkRepo.removeCategory(id)) throw errors.notFound('分类');
}
