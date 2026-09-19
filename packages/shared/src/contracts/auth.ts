import { z } from 'zod';

/** 登录入参 */
export const LoginInput = z.object({
  /** 单用户模式，只有密码 */
  password: z.string().min(1, '请输入密码').max(200),
  /** 记住我：会话有效期取 settings['security.sessionDays'] */
  rememberMe: z.boolean().default(false),
});
export type LoginInput = z.infer<typeof LoginInput>;

/** 修改密码入参 */
export const ChangePasswordInput = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z
    .string()
    .min(8, '新密码至少 8 位')
    .max(200)
    .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), '新密码需同时包含字母与数字'),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;

/** 解锁入参（自动锁定后重新输入密码） */
export const UnlockInput = z.object({
  password: z.string().min(1),
});
export type UnlockInput = z.infer<typeof UnlockInput>;

/** 当前用户信息（头像为设计稿里的单字母占位） */
export const CurrentUser = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string().nullable(),
  avatarText: z.string().nullable(),
  /**
   * 图片头像的可访问 URL（带版本参数，更新后缓存自动失效）；
   * null 表示未上传图片头像，前端回退到 avatarText 字符头像。
   */
  avatarUrl: z.string().nullable(),
  lastLoginAt: z.number().int().nullable(),
});
export type CurrentUser = z.infer<typeof CurrentUser>;

/**
 * 更新个人信息入参。
 *
 * avatarText 是「单字符头像」：用码点校验而不是字符串长度，
 * 否则一个 emoji（UTF-16 长 2）会被误拒。
 */
export const UpdateProfileInput = z.object({
  displayName: z.string().trim().min(1, '昵称不能为空').max(20, '昵称最多 20 个字'),
  avatarText: z
    .string()
    .trim()
    .min(1, '头像字符不能为空')
    .refine((v) => Array.from(v).length === 1, '头像只能是 1 个字符'),
});
export type UpdateProfileInput = z.infer<typeof UpdateProfileInput>;

/** 登录成功响应 */
export const LoginResult = z.object({
  user: CurrentUser,
  /** 会话过期时间（Unix 毫秒），前端用于提示「登录状态即将失效」 */
  expiresAt: z.number().int(),
});
export type LoginResult = z.infer<typeof LoginResult>;
