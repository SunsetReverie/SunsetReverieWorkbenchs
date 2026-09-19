import { z } from 'zod';
import { PaginationQuery } from './common';

/**
 * 文件（附件）契约。
 *
 * 表结构见 docs/数据库设计.md §2.6，接口见 docs/API接口清单.md §3.7。
 *
 * 命名说明：对外叫 `FileItem` 而不是 `File` —— `File` 是浏览器与 Node
 * 都内置的全局类名，同名导出会在 import 处静默遮蔽它（`new File(...)` 直接报错）。
 */

/** 文件大类 */
export const FILE_CATEGORIES = ['image', 'document', 'archive', 'text'] as const;

/** 大类枚举 */
export const FileCategory = z.enum(FILE_CATEGORIES);
export type FileCategory = z.infer<typeof FileCategory>;

/** 文件 */
export const FileItem = z.object({
  id: z.string(),
  /** 原始文件名（已净化），仅用于展示与下载 */
  name: z.string(),
  /** 扩展名（小写、不含点） */
  ext: z.string(),
  /** 真实类型：由服务端按文件头判定，不是客户端声明的 */
  mime: z.string(),
  /** 字节数 */
  size: z.number().int().nonnegative(),
  /** 所属文件夹；null 表示根目录 */
  folderId: z.string().nullable(),
  /** sha256（前 16 位，够用且不至于让响应变臃肿） */
  checksum: z.string(),
  /** 图片 / PDF 尺寸；非图片或解析失败为 null */
  width: z.number().int().nullable(),
  height: z.number().int().nullable(),
  isStarred: z.boolean(),
  /** 是否允许内联预览（SVG 等一律为 false） */
  previewable: z.boolean(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type FileItem = z.infer<typeof FileItem>;

/** 文件文件夹 */
export const FileFolder = z.object({
  id: z.string(),
  name: z.string(),
  parentId: z.string().nullable(),
  isStarred: z.boolean(),
  /** NULL | 'month'：自动按月归档 */
  autoRule: z.string().nullable(),
  sortOrder: z.number().int(),
  /** 文件夹内未删除的文件数 */
  fileCount: z.number().int().nonnegative(),
  /** 文件夹内文件总字节数 */
  totalSize: z.number().int().nonnegative(),
  createdAt: z.number().int(),
});
export type FileFolder = z.infer<typeof FileFolder>;

/** 列表查询 */
export const FileListQuery = PaginationQuery.extend({
  folderId: z.string().max(64).optional(),
  /** 按扩展名筛选，逗号分隔 */
  ext: z.string().max(200).optional(),
  /** 按大类筛选 */
  category: FileCategory.optional(),
  starred: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
  q: z.string().trim().max(200).optional(),
  sort: z.enum(['createdAt', 'updatedAt', 'name', 'size']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type FileListQuery = z.infer<typeof FileListQuery>;

/** 更新文件（重命名 / 移动 / 星标） */
export const UpdateFileInput = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  folderId: z.string().max(64).nullable().optional(),
  isStarred: z.boolean().optional(),
});
export type UpdateFileInput = z.infer<typeof UpdateFileInput>;

/** 创建 / 更新文件夹 */
export const CreateFileFolderInput = z.object({
  name: z.string().trim().min(1).max(50),
  parentId: z.string().max(64).nullable().optional(),
  autoRule: z.enum(['month']).nullable().optional(),
});
export type CreateFileFolderInput = z.infer<typeof CreateFileFolderInput>;

/** 更新文件夹 */
export const UpdateFileFolderInput = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  parentId: z.string().max(64).nullable().optional(),
  isStarred: z.boolean().optional(),
  autoRule: z.enum(['month']).nullable().optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateFileFolderInput = z.infer<typeof UpdateFileFolderInput>;

/**
 * 上传失败明细。
 *
 * 服务端刻意**不因单个文件失败而整体失败**：一次拖 20 个文件，
 * 其中一个是 `.exe`，正确的行为是收下 19 个并说明那一个为什么被拒，
 * 而不是让用户去猜是哪一个、再重拖一遍。
 */
export const UploadFailure = z.object({
  /** 原始文件名（未净化，方便用户对号入座） */
  name: z.string(),
  /** 失败原因（可直接展示） */
  reason: z.string(),
  /** 业务错误码 */
  code: z.number().int(),
});
export type UploadFailure = z.infer<typeof UploadFailure>;

/** 上传结果 */
export const UploadResult = z.object({
  succeeded: z.array(FileItem),
  failed: z.array(UploadFailure),
  /** 命中「秒传」而复用的文件 id（内容已存在，未重复落盘） */
  deduplicated: z.array(z.string()),
});
export type UploadResult = z.infer<typeof UploadResult>;

/** 存储概览（设计稿「存储概览」条） */
export const StorageOverview = z.object({
  /** 全部附件字节数 */
  totalBytes: z.number().int().nonnegative(),
  /** 文件总数（未删除） */
  fileCount: z.number().int().nonnegative(),
  /** 回收站中的文件数（软删未清理） */
  trashedCount: z.number().int().nonnegative(),
  /** 按大类的占用 */
  byCategory: z.array(
    z.object({
      category: FileCategory,
      bytes: z.number().int().nonnegative(),
      count: z.number().int().nonnegative(),
    }),
  ),
  /** 数据库文件字节数 */
  databaseBytes: z.number().int().nonnegative(),
});
export type StorageOverview = z.infer<typeof StorageOverview>;

/* ==================== 回收站 ==================== */

/**
 * 回收站中的文件。
 *
 * 在 `FileItem` 基础上补充 `deletedAt`：回收站列表的核心信息是
 * 「什么时候删的」—— 用户据此判断还剩几天可以反悔（保留期 7 天）。
 */
export const TrashedFile = FileItem.extend({
  /** 软删时间（Unix 毫秒）；超过保留期后由 `pnpm gc:files` 物理清理 */
  deletedAt: z.number().int(),
});
export type TrashedFile = z.infer<typeof TrashedFile>;

/** 回收站列表查询 */
export const TrashListQuery = PaginationQuery.extend({
  /** 按文件名模糊搜索 */
  q: z.string().trim().max(200).optional(),
});
export type TrashListQuery = z.infer<typeof TrashListQuery>;

/** 清空回收站的结果 */
export const TrashEmptyResult = z.object({
  /** 彻底删除的文件数 */
  removed: z.number().int().nonnegative(),
  /** 释放的磁盘字节数 */
  freedBytes: z.number().int().nonnegative(),
});
export type TrashEmptyResult = z.infer<typeof TrashEmptyResult>;

/**
 * 上传的查询参数。
 *
 * 单独定义而不是从 `FileListQuery` 里 pick：上传只关心「放进哪个文件夹」，
 * 让上传接口也接受 `sort` / `order` 这类列表参数，会让人以为它们是生效的。
 */
export const UploadFileQuery = z.object({
  /** 目标文件夹；不传表示根目录 */
  folderId: z.string().max(64).optional(),
});
export type UploadFileQuery = z.infer<typeof UploadFileQuery>;

/** 读取原始文件的查询参数 */
export const RawFileQuery = z.object({
  /** 内联预览还是下载；服务端会对 SVG 等强制降级为 attachment */
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
});
export type RawFileQuery = z.infer<typeof RawFileQuery>;
