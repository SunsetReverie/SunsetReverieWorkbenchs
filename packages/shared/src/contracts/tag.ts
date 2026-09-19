import { z } from 'zod';

/**
 * 标签契约。
 *
 * ## 作用域（scope）：标签按模块隔离
 *
 * `todo` / `note` / `bookmark` 各有**独立字典**：同名不冲突
 * （数据库唯一约束是 `(scope, name)`），一方的标签也不会出现在
 * 另一方的选择器里。
 *
 * 早期版本是三模块共用一张全局表，实践中发现不合适：
 * 同一个词在待办和笔记里的语义并不一致（待办的「设计」是任务分类，
 * 笔记的「设计」是文章主题），共用让两边的候选列表互相污染。
 * 存量数据在 migration（`20260918000000_tag_scope`）中按实际关联
 * 复制成了各模块的副本。
 */

/** 标签作用域（所属模块） */
export const TAG_SCOPES = ['todo', 'note', 'bookmark'] as const;

/** 标签作用域枚举 */
export const TagScope = z.enum(TAG_SCOPES);
export type TagScope = z.infer<typeof TagScope>;

/** 标签可选色（对应设计稿 .tag 的 c-blue / c-pink / c-green / c-orange） */
export const TAG_COLORS = ['blue', 'pink', 'green', 'orange', 'purple', 'red'] as const;

/** 标签色枚举 */
export const TagColor = z.enum(TAG_COLORS);
export type TagColor = z.infer<typeof TagColor>;

/** 标签实体 */
export const Tag = z.object({
  id: z.string(),
  name: z.string(),
  /** 所属模块；同一个名字可以在不同模块各存在一个 */
  scope: TagScope,
  /** 可选色；创建时未指定则由服务端按名称哈希分配（见 core/tag/color），展示层对 null 同样哈希兜底 */
  color: TagColor.nullable(),
  createdAt: z.number().int(),
});
export type Tag = z.infer<typeof Tag>;

/** 带使用次数的标签（标签云用） */
export const TagWithUsage = Tag.extend({
  /** 关联的实体数量（只统计本作用域内的关联） */
  usageCount: z.number().int().nonnegative(),
});
export type TagWithUsage = z.infer<typeof TagWithUsage>;

/** 列出标签的查询参数 */
export const ListTagsQuery = z.object({
  /** 只返回该作用域的标签 */
  scope: TagScope,
});
export type ListTagsQuery = z.infer<typeof ListTagsQuery>;

/** 创建标签 */
export const CreateTagInput = z.object({
  name: z.string().trim().min(1).max(30),
  /** 所属模块：选择器在哪个模块打开，就创建哪个模块的标签 */
  scope: TagScope,
  color: TagColor.nullable().optional(),
});
export type CreateTagInput = z.infer<typeof CreateTagInput>;

/** 更新标签（scope 不可改：跨模块移动没有真实需求，改名/改色足够） */
export const UpdateTagInput = z.object({
  name: z.string().trim().min(1).max(30).optional(),
  color: TagColor.nullable().optional(),
});
export type UpdateTagInput = z.infer<typeof UpdateTagInput>;
