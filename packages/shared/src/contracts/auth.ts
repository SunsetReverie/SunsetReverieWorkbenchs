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
  lastLoginAt: z.number().int().nullable(),
});
export type CurrentUser = z.infer<typeof CurrentUser>;

/** 登录成功响应 */
export const LoginResult = z.object({
  user: CurrentUser,
  /** 会话过期时间（Unix 毫秒），前端用于提示「登录状态即将失效」 */
  expiresAt: z.number().int(),
});
export type LoginResult = z.infer<typeof LoginResult>;
