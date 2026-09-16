import { z } from 'zod';
import { PaginationQuery } from './common';

/**
 * 笔记契约。
 *
 * 表结构与业务规则见 docs/数据库设计.md §2.4。
 *
 * 关键约定：**列表接口不返回 `contentMd`**。
 * 笔记正文可能有几十 KB，列表一次拉 50 条就是几 MB —— 而列表只需要摘要。
 * 因此列表用 `Note`，详情/保存用 `NoteDetail`。两者的区分是刻意的，
 * 不是「多一个可选字段」那种含糊设计。
 */

/** 笔记（列表形态：不含正文） */
export const Note = z.object({
  id: z.string(),
  title: z.string(),
  /** 所属文件夹；null 表示未归类 */
  folderId: z.string().nullable(),
  /** 纯文本摘要（渲染后截断，供列表与搜索结果用） */
  excerpt: z.string(),
  /** 字数（中文按字符、英文按单词） */
  wordCount: z.number().int().nonnegative(),
  /** 是否置顶 */
  isPinned: z.boolean(),
  /** 置顶时间；未置顶为 null */
  pinnedAt: z.number().int().nullable(),
  /** 关联标签 id */
  tagIds: z.array(z.string()),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Note = z.infer<typeof Note>;

/** 笔记详情（含完整 Markdown 正文） */
export const NoteDetail = Note.extend({
  contentMd: z.string(),
});
export type NoteDetail = z.infer<typeof NoteDetail>;

/** 笔记文件夹 */
export const NoteFolder = z.object({
  id: z.string(),
  name: z.string(),
  /** 父文件夹；目前只支持一层，保留字段以便将来扩展 */
  parentId: z.string().nullable(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type NoteFolder = z.infer<typeof NoteFolder>;

/** 文件夹树（带笔记数量，供侧栏展示） */
export const NoteFolderWithCount = NoteFolder.extend({
  /** 该文件夹下未删除的笔记数 */
  noteCount: z.number().int().nonnegative(),
});
export type NoteFolderWithCount = z.infer<typeof NoteFolderWithCount>;

/** 列表排序维度 */
export const NOTE_SORTS = ['updatedAt', 'createdAt', 'title'] as const;

/** 列表查询参数 */
export const NoteListQuery = PaginationQuery.extend({
  /**
   * 文件夹筛选。
   * 传具体 id 表示该文件夹；**传 `root` 表示未归类**（`folderId IS NULL`）。
   * 用字符串 `root` 而不是传 null，是因为查询串里无法区分「没传」与「传了空」。
   */
  folderId: z.string().max(64).optional(),
  /** 标签筛选，逗号分隔（命中任一即可） */
  tagIds: z.string().max(1000).optional(),
  /** 关键词（匹配标题与正文） */
  q: z.string().trim().max(200).optional(),
  /** 只看置顶 */
  pinned: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
  /** 排序字段，默认按更新时间倒序 */
  sort: z.enum(NOTE_SORTS).default('updatedAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type NoteListQuery = z.infer<typeof NoteListQuery>;

/** 创建笔记（标题可空：新建后未命名是正常状态） */
export const CreateNoteInput = z.object({
  title: z.string().trim().max(200).optional(),
  folderId: z.string().max(64).nullable().optional(),
  contentMd: z.string().max(500_000).optional(),
  tagIds: z.array(z.string()).max(20).optional(),
});
export type CreateNoteInput = z.infer<typeof CreateNoteInput>;

/** 更新笔记（局部；保存即走此接口） */
export const UpdateNoteInput = z.object({
  title: z.string().trim().max(200).optional(),
  folderId: z.string().max(64).nullable().optional(),
  contentMd: z.string().max(500_000).optional(),
  tagIds: z.array(z.string()).max(20).optional(),
  isPinned: z.boolean().optional(),
  /**
   * 乐观锁：自动保存场景下必须带。
   * 同一个笔记可能在两个窗口打开，没有版本校验就会互相覆盖。
   */
  expectedUpdatedAt: z.number().int().optional(),
});
export type UpdateNoteInput = z.infer<typeof UpdateNoteInput>;

/** 创建 / 更新文件夹 */
export const CreateFolderInput = z.object({
  name: z.string().trim().min(1).max(50),
  parentId: z.string().max(64).nullable().optional(),
});
export type CreateFolderInput = z.infer<typeof CreateFolderInput>;

/** 更新文件夹 */
export const UpdateFolderInput = z.object({
  name: z.string().trim().min(1).max(50).optional(),
  parentId: z.string().max(64).nullable().optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateFolderInput = z.infer<typeof UpdateFolderInput>;

/* ==================== 导入 / 导出 ==================== */

/**
 * 一个导入过程中的问题。
 *
 * `name` 用**原始文件名**（未净化）—— 用户要能对上号是哪个文件出问题了。
 * 净化后的名字可能与磁盘上看到的不一样（非法字符被替换成下划线），
 * 拿它去对号会让人怀疑自己选错了文件。
 */
export const NoteImportIssue = z.object({
  name: z.string(),
  reason: z.string(),
});
export type NoteImportIssue = z.infer<typeof NoteImportIssue>;

/**
 * 批量导入的结果。
 *
 * ## `skipped` 与 `errors` 是两件不同的事
 *
 * - `skipped`：**文件是好的**，只是没什么可导入的（空文件、或只有 frontmatter）。
 *   这是中性信息 —— 界面用普通提示即可。
 * - `errors`：**文件有问题**（不是 UTF-8、超过大小上限、读取失败）。
 *   这是警告 —— 界面要标出来，因为用户可能以为导入成功了。
 *
 * 合成一个数组的话，界面只能统一按错误展示，
 * 于是「空文件被跳过」会跟「编码不对」长得一样。
 */
export const ImportNotesQuery = z.object({
  /** 目标文件夹；不传表示未归类 */
  folderId: z.string().max(64).optional(),
});
export type ImportNotesQuery = z.infer<typeof ImportNotesQuery>;

export const NoteImportResult = z.object({
  imported: z.array(Note),
  skipped: z.array(NoteImportIssue),
  errors: z.array(NoteImportIssue),
});
export type NoteImportResult = z.infer<typeof NoteImportResult>;
