import { z } from 'zod';
import { PASSWORD_CATEGORIES } from '../constants/password';

/**
 * 密码管理器契约。
 *
 * 采用「本地库 + 默认隐藏」方案：密码以明文存进本机 SQLite，
 * 接口按原值读写，界面默认用圆点遮蔽，并提供显示/隐藏与复制按钮。
 * 这里不引入主密码与加密流程 —— 单用户本机服务依赖登录与系统文件权限保护。
 */

/** 密码分类 */
export const PasswordCategorySchema = z.enum(PASSWORD_CATEGORIES);
export type PasswordCategory = z.infer<typeof PasswordCategorySchema>;

/** 一条密码记录 */
export const PasswordEntry = z.object({
  id: z.string(),
  /** 记录名，如「GitHub」「公司邮箱」 */
  title: z.string(),
  /** 账号 / 用户名；允许为空（如 Wi-Fi 密码） */
  username: z.string(),
  /** 密码原文；仅界面默认遮蔽，接口按原值传输 */
  password: z.string(),
  category: PasswordCategorySchema,
  /** 关联网址，规范化后的 http(s) 地址；允许为空 */
  website: z.string(),
  note: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type PasswordEntry = z.infer<typeof PasswordEntry>;

/** 新建密码记录 */
export const CreatePasswordInput = z.object({
  title: z.string().trim().min(1).max(100),
  username: z.string().trim().max(100).default(''),
  password: z.string().min(1).max(500),
  category: PasswordCategorySchema.default('other'),
  website: z.string().trim().max(500).default(''),
  note: z.string().trim().max(1000).default(''),
});
export type CreatePasswordInput = z.infer<typeof CreatePasswordInput>;

/** 局部更新密码记录（只提交要改的字段） */
export const UpdatePasswordInput = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  username: z.string().trim().max(100).optional(),
  password: z.string().min(1).max(500).optional(),
  category: PasswordCategorySchema.optional(),
  website: z.string().trim().max(500).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type UpdatePasswordInput = z.infer<typeof UpdatePasswordInput>;

/** 密码记录 id 路径参数 */
export const PasswordIdParam = z.object({ id: z.string().min(1) });
export type PasswordIdParam = z.infer<typeof PasswordIdParam>;

/** 密码列表查询（关键词 + 分类筛选） */
export const PasswordListQuery = z.object({
  /** 同时匹配标题、账号、网址与备注（大小写不敏感） */
  q: z.string().trim().max(100).optional(),
  category: PasswordCategorySchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type PasswordListQuery = z.infer<typeof PasswordListQuery>;
