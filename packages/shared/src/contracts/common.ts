import { z } from 'zod';

/**
 * 统一响应结构：`{ code, data, message }`
 *
 * code = 0 表示成功，非 0 为业务错误码（见 constants/errors.ts）。
 * HTTP 状态码同时保持语义化 —— 不要一律 200，否则前端的拦截器
 * 与浏览器调试都不好用。
 */
export interface ApiResponse<T> {
  /** 业务错误码，0 表示成功 */
  code: number;
  /** 业务数据，失败时为 null */
  data: T | null;
  /** 面向用户的提示文案 */
  message: string;
}

/** 分页请求参数（所有列表接口通用） */
export const PaginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof PaginationQuery>;

/** 分页响应体 */
export const paginated = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    list: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
  });

/** 分页响应的 TS 形态 */
export interface Paginated<T> {
  list: T[];
  total: number;
  page: number;
  pageSize: number;
}

/**
 * 路径参数：单实体 id。
 *
 * 刻意不校验「必须是 ULID」：主键形态将来可能变化（导入外部数据时），
 * 把格式校验绑死在路由上会让那种变化变成一次全局改动。
 * 长度上限只是防滥用。
 */
export const IdParam = z.object({
  id: z.string().min(1).max(64),
});
export type IdParam = z.infer<typeof IdParam>;

/** 所有实体共用的时间戳字段（Unix 毫秒，UTC） */
export const Timestamps = z.object({
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

/** 软删除标记：非空即已删除 */
export const SoftDeletable = z.object({
  deletedAt: z.number().int().nullable(),
});

/** 列表排序参数：`updated_at:desc` 形式，多字段用逗号分隔 */
export const SortQuery = z.object({
  sort: z
    .string()
    .regex(/^[a-z_]+:(asc|desc)(,[a-z_]+:(asc|desc))*$/, '排序格式应为 field:asc|desc')
    .optional(),
});
