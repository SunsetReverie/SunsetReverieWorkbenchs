import { z } from 'zod';

/**
 * 标签契约（跨模块共用）。
 *
 * 标签不做作用域隔离：待办、笔记、收藏共用同一张 `tags` 表，
 * 语义一致且能让「标签云」跨模块聚合。代价是可能出现「设计」这类
 * 同名标签被多模块复用 —— 这正是期望行为（见 docs/数据库设计.md §2.2）。
 */

/** 标签可选色（对应设计稿 .tag 的 c-blue / c-pink / c-green / c-orange） */
export const TAG_COLORS = ['blue', 'pink', 'green', 'orange', 'purple', 'red'] as const;

/** 标签色枚举 */
export const TagColor = z.enum(TAG_COLORS);

/** 标签实体 */
export const Tag = z.object({
  id: z.string(),
  name: z.string(),
  /** 可选色；为空时前端按名称哈希取一个稳定色 */
  color: TagColor.nullable(),
  createdAt: z.number().int(),
});
export type Tag = z.infer<typeof Tag>;

/** 带使用次数的标签（标签云用） */
export const TagWithUsage = Tag.extend({
  /** 关联的实体数量（按模块分别统计后传入） */
  usageCount: z.number().int().nonnegative(),
});
export type TagWithUsage = z.infer<typeof TagWithUsage>;

/** 创建标签 */
export const CreateTagInput = z.object({
  name: z.string().trim().min(1).max(30),
  color: TagColor.nullable().optional(),
});
export type CreateTagInput = z.infer<typeof CreateTagInput>;

/** 更新标签 */
export const UpdateTagInput = z.object({
  name: z.string().trim().min(1).max(30).optional(),
  color: TagColor.nullable().optional(),
});
export type UpdateTagInput = z.infer<typeof UpdateTagInput>;
