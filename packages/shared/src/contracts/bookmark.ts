import { z } from 'zod';
import { PaginationQuery } from './common';

/**
 * 收藏契约。
 *
 * 表结构见 docs/数据库设计.md §2.5，接口见 docs/API接口清单.md §3.5。
 *
 * 与笔记的关键差异：收藏的「内容」是**外部网页**，
 * 因此多了一个 `metaStatus` 字段来表达「元数据抓取成功/失败」——
 * 抓取失败不该阻塞收藏创建，用户手填的标题同样有效。
 */

/** 元数据抓取状态 */
export const META_STATUSES = ['none', 'ok', 'failed'] as const;

/** 元数据状态枚举 */
export const MetaStatus = z.enum(META_STATUSES);
export type MetaStatus = z.infer<typeof MetaStatus>;

/** 收藏 */
export const Bookmark = z.object({
  id: z.string(),
  /** 原始地址（已规范化） */
  url: z.string(),
  /** 展示用域名 */
  domain: z.string(),
  title: z.string(),
  description: z.string(),
  /** 图标地址；抓取失败或站点未提供时为 null，前端降级为域名首字母色块 */
  faviconUrl: z.string().nullable(),
  /** 所属分类；null 表示未分类 */
  categoryId: z.string().nullable(),
  /** 是否星标（「精选」） */
  isStarred: z.boolean(),
  /** 元数据抓取状态 */
  metaStatus: MetaStatus,
  /** 关联标签 id */
  tagIds: z.array(z.string()),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Bookmark = z.infer<typeof Bookmark>;

/** 收藏分类 */
export const BookmarkCategory = z.object({
  id: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
});
export type BookmarkCategory = z.infer<typeof BookmarkCategory>;

/** 分类（带收藏数量，供筛选胶囊展示） */
export const BookmarkCategoryWithCount = BookmarkCategory.extend({
  /** 该分类下未删除的收藏数 */
  bookmarkCount: z.number().int().nonnegative(),
});
export type BookmarkCategoryWithCount = z.infer<typeof BookmarkCategoryWithCount>;

/** 列表查询参数 */
export const BookmarkListQuery = PaginationQuery.extend({
  /** 分类筛选；`uncategorized` 表示未分类 */
  categoryId: z.string().max(64).optional(),
  /** 标签筛选，逗号分隔（命中任一即可） */
  tagIds: z.string().max(1000).optional(),
  /** 只看星标 */
  starred: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
  /** 关键词（匹配标题与描述） */
  q: z.string().trim().max(200).optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'title']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type BookmarkListQuery = z.infer<typeof BookmarkListQuery>;

/** 创建收藏 */
export const CreateBookmarkInput = z.object({
  /** 地址；服务端会再规范化一次，前端传来的不做信任 */
  url: z.string().trim().min(1).max(2000),
  /** 标题；留空表示「由服务端抓取」 */
  title: z.string().trim().max(300).optional(),
  description: z.string().trim().max(1000).optional(),
  categoryId: z.string().max(64).nullable().optional(),
  tagIds: z.array(z.string()).max(20).optional(),
  /**
   * 是否在创建时同步抓取元数据。
   * 默认 true：新建收藏时自动补全标题与描述是最省事的行为；
   * 批量导入时传 false 可以避免一次导入触发几十个外部请求。
   */
  fetchMeta: z.boolean().optional(),
});
export type CreateBookmarkInput = z.infer<typeof CreateBookmarkInput>;

/** 更新收藏 */
export const UpdateBookmarkInput = z.object({
  url: z.string().trim().min(1).max(2000).optional(),
  title: z.string().trim().max(300).optional(),
  description: z.string().trim().max(1000).optional(),
  categoryId: z.string().max(64).nullable().optional(),
  tagIds: z.array(z.string()).max(20).optional(),
  isStarred: z.boolean().optional(),
});
export type UpdateBookmarkInput = z.infer<typeof UpdateBookmarkInput>;

/** 创建 / 更新分类 */
export const CreateCategoryInput = z.object({
  name: z.string().trim().min(1).max(50),
});
export type CreateCategoryInput = z.infer<typeof CreateCategoryInput>;

/** 更新分类 */
export const UpdateCategoryInput = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateCategoryInput = z.infer<typeof UpdateCategoryInput>;

/** 元数据抓取入参 */
export const FetchMetaInput = z.object({
  url: z.string().trim().min(1).max(2000),
});
export type FetchMetaInput = z.infer<typeof FetchMetaInput>;

/** 抓取到的元数据（预抓取接口的响应） */
export const BookmarkMeta = z.object({
  /** 规范化后的地址 */
  url: z.string(),
  /** 展示用域名 */
  domain: z.string(),
  title: z.string(),
  description: z.string(),
  faviconUrl: z.string().nullable(),
});
export type BookmarkMeta = z.infer<typeof BookmarkMeta>;

/* ==================== 批量导入 / 导出 ==================== */

/**
 * 批量导入的单条书签（来自浏览器书签 HTML 的解析结果）。
 *
 * 没有 description / favicon：浏览器书签文件里本来就没有这些信息，
 * 导入也不抓元数据（`CreateBookmarkInput.fetchMeta: false` 的预留场景），
 * 标题直接用书签条目的文本。
 */
export const ImportBookmarkItem = z.object({
  /** 地址；服务端逐条规范化，非法的计入 invalid 而不是让整批失败 */
  url: z.string().trim().min(1).max(2000),
  /** 标题；书签条目的文本，可能为空 */
  title: z.string().trim().max(300).optional(),
  /**
   * 来源文件夹名（浏览器书签的目录层级）。
   * 与分类名同上限（50）：folderAsCategory 开启时它会被直接用作分类名。
   */
  folder: z.string().trim().min(1).max(50).optional(),
});
export type ImportBookmarkItem = z.infer<typeof ImportBookmarkItem>;

/** 批量导入入参 */
export const ImportBookmarksInput = z.object({
  /** 待导入的书签；上限 2000 —— Fastify 默认 bodyLimit 1MB 内的安全余量 */
  items: z.array(ImportBookmarkItem).min(1).max(2000),
  /** 全部导入到该分类；null / 省略表示未分类 */
  categoryId: z.string().max(64).nullable().optional(),
  /**
   * 是否按 `folder` 字段自动归类：同名分类不存在则创建。
   * 开启时 `categoryId` 只对没有 folder 的条目生效。
   */
  folderAsCategory: z.boolean().optional(),
});
export type ImportBookmarksInput = z.infer<typeof ImportBookmarksInput>;

/** 批量导入结果 */
export const ImportBookmarksResult = z.object({
  /** 成功导入的条数 */
  imported: z.number().int().nonnegative(),
  /** 因地址重复（含曾收藏后删除的）被跳过的条数 */
  duplicates: z.number().int().nonnegative(),
  /** 因地址非法（非 http/https 或格式错误）被跳过的条数 */
  invalid: z.number().int().nonnegative(),
  /** 本次按文件夹新建的分类数 */
  categoriesCreated: z.number().int().nonnegative(),
});
export type ImportBookmarksResult = z.infer<typeof ImportBookmarksResult>;

/** 导出结果（Netscape 书签 HTML，浏览器可直接导入） */
export const BookmarksExport = z.object({
  /** HTML 全文（`<!DOCTYPE NETSCAPE-Bookmark-file-1>` 开头） */
  content: z.string(),
  /** 导出的书签条数 */
  count: z.number().int().nonnegative(),
});
export type BookmarksExport = z.infer<typeof BookmarksExport>;
