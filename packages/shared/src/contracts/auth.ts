import { z } from 'zod';

/** 密码最小长度 */
export const PASSWORD_MIN_LENGTH = 8;

/** 密码长度上限（防止超长输入拖慢 scrypt） */
export const PASSWORD_MAX_LENGTH = 200;

/**
 * 密码强度要求的提示文案。
 *
 * 与下面的 `PasswordRule` 是**同一份规则的两种呈现**：
 * 前端把它显示在输入框下方，后端用它生成校验错误。
 * 抽成常量而不是各处手写，避免「提示说 8 位、实际校验 10 位」这类分叉。
 */
export const PASSWORD_RULE_HINT = '至少 8 位，且同时包含字母与数字';

/**
 * 密码强度规则（初始化设置密码 / 修改密码共用）。
 *
 * 三处（初始化、改密、CLI 脚本）必须一致：规则一旦分叉，
 * 会出现「初始化能设的密码，改密时反被拒绝」这种自相矛盾的体验。
 */
const PasswordRule = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `密码至少 ${PASSWORD_MIN_LENGTH} 位`)
  .max(PASSWORD_MAX_LENGTH, '密码过长')
  .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), '密码需同时包含字母与数字');

/**
 * 用同一份 PasswordRule 取首个可读错误，供前端本地校验使用。
 *
 * 本地与后端共用同一条规则，避免「提示说 8 位、实际校验 10 位」这类分叉。
 */
export function passwordRuleError(password: string): string | null {
  const parsed = PasswordRule.safeParse(password);
  return parsed.success
    ? null
    : (parsed.error.issues[0]?.message ?? `密码需满足：${PASSWORD_RULE_HINT}`);
}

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
  newPassword: PasswordRule,
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>;

/**
 * 首次初始化入参。
 *
 * 单用户模式：登录只用密码，因此这里收的是**显示名称**（界面上显示的名字）
 * 与密码本身。用户名由服务端固定为 `local`，不需要用户填 ——
 * 收一个登录时根本不用的字段只会让人困惑。
 */
export const SetupInput = z.object({
  displayName: z.string().trim().max(20, '名称最多 20 个字').default('本地用户'),
  password: PasswordRule,
});
export type SetupInput = z.infer<typeof SetupInput>;

/** 初始化状态（前端启动时探测：是否需要先进初始化页） */
export const SetupStatus = z.object({
  /** 是否已存在本地账户；false 表示需要先完成初始化 */
  initialized: z.boolean(),
});
export type SetupStatus = z.infer<typeof SetupStatus>;

/**
 * 恢复码长度（字符数）。
 *
 * 字符表 32 个（去掉了易混的 0/O/1/I/L），每位约 5 bit，20 位 ≈ 100 bit ——
 * 暴力猜中的概率可以忽略，不必再加位；再长则抄写与核对成本陡增。
 */
export const RECOVERY_CODE_LENGTH = 20;

/** 恢复码展示分组：4 组 5 位，便于抄写与核对 */
export const RECOVERY_CODE_GROUP = 5;

/**
 * 恢复码提示文案。
 *
 * 设置页与登录页共用同一份：两处说法一旦分叉，会出现
 * 「一处说仅显示一次、另一处说可再次查看」这种自相矛盾的指引。
 */
export const RECOVERY_CODE_HINT = '仅显示一次，请抄写后离线保存；忘记密码时用它重置';

/** 恢复码状态（设置页展示：是否已设置、何时生成） */
export const RecoveryCodeStatus = z.object({
  /** 是否已设置恢复码 */
  enabled: z.boolean(),
  /** 生成时间（Unix 毫秒）；未设置时为 null */
  createdAt: z.number().int().nullable(),
});
export type RecoveryCodeStatus = z.infer<typeof RecoveryCodeStatus>;

/**
 * 新生成的恢复码。
 *
 * 明文**只在这一刻返回一次**：库里存的是 scrypt 哈希（与密码同一套结构），
 * 之后任何接口都无法再读出它 —— 这正是它比「密保问题」可靠的地方。
 */
export const RecoveryCodeIssued = z.object({
  /** 明文恢复码（已按 4×5 分组，便于展示） */
  code: z.string(),
  /** 生成时间（Unix 毫秒） */
  createdAt: z.number().int(),
});
export type RecoveryCodeIssued = z.infer<typeof RecoveryCodeIssued>;

/**
 * 凭恢复码重置密码的入参（**无需登录**）。
 *
 * 忘记密码时唯一的「保留数据」路径；恢复码用后即废（一次性）。
 */
export const RecoveryResetInput = z.object({
  /** 用户抄写的恢复码（大小写、连字符、空格都由服务端规范化后再校验） */
  recoveryCode: z.string().trim().min(1, '请输入恢复码').max(64),
  /** 新密码（与初始化、改密同一套强度规则） */
  newPassword: PasswordRule,
});
export type RecoveryResetInput = z.infer<typeof RecoveryResetInput>;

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
  /**
   * 会话 token —— **仅桌面端下发**。
   *
   * 浏览器端永远不返回：token 只走 httpOnly Cookie，脚本读不到才谈得上防护 XSS。
   * 只有请求头带 `X-Client: desktop` 时才把它放进响应体；桌面端随后存进
   * Electron 的 `safeStorage`，并以 `Authorization: Bearer` 使用。
   *
   * 为什么桌面端要另走一套：连远程后台时是**跨源**，Cookie 方案要同时满足
   * `SameSite=None`、CORS 携带凭证与三方 Cookie 策略，三处都可能静默失效
   * （决策与理由见 PLAN §3.6.2）。
   */
  token: z.string().optional(),
});
export type LoginResult = z.infer<typeof LoginResult>;
