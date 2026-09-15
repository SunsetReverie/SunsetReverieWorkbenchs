import { createHash, randomBytes } from 'node:crypto';
import { ERROR_CODES, SESSION_TOKEN, type CurrentUser } from '@workbench/shared';
import { AppError } from '../lib/errors';
import { hashPassword, parsePasswordParams, verifyPassword } from '../lib/password';
import * as sessionRepo from '../repositories/session.repo';
import * as userRepo from '../repositories/user.repo';
import { getSettings } from './settings.service';

/** 一天的毫秒数 */
const DAY_MS = 86_400_000;

/** 连续失败多少次后开始退避 */
const MAX_FAILURES = 5;

/** 退避上限（毫秒） */
const MAX_BACKOFF_MS = 60_000;

/** 刷新 lastSeenAt 的最小间隔：避免每个请求都写一次库 */
const TOUCH_INTERVAL_MS = 5 * 60_000;

/**
 * 登录失败退避表。
 *
 * 放在进程内存里就够：单用户、单进程、无横向扩展。
 * 若将来多进程，这里要换成数据库或 Redis —— 但那时架构本来就该重估。
 */
const loginFailures = new Map<string, { count: number; nextAllowedAt: number }>();

/**
 * 计算 token 的 sha256（库内只存这个值）。
 *
 * @param token 明文 token
 * @returns sha256 的 hex 表示
 */
function hashToken(token: string): string {
  return createHash(SESSION_TOKEN.HASH).update(token).digest('hex');
}

/**
 * 生成会话 token（256 位随机）。
 *
 * @returns hex 编码的 token
 */
function generateToken(): string {
  return randomBytes(SESSION_TOKEN.BYTES).toString('hex');
}

/**
 * 把用户行映射为对外的 CurrentUser。
 *
 * 映射放在 service 而不是 repo：repo 只认表结构，对外 DTO 属于契约层。
 *
 * @param row 用户行
 * @returns 对外的用户信息（不含密码相关字段）
 */
export function toCurrentUser(row: userRepo.UserRow): CurrentUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatarText: row.avatarText,
    lastLoginAt: row.lastLoginAt,
  };
}

/**
 * 检查该来源是否处于登录退避期。
 *
 * @param key 退避键（通常是客户端 IP）
 * @throws AppError(TOO_MANY_REQUESTS) 处于退避期时抛出，并附带剩余秒数
 */
function assertNotThrottled(key: string): void {
  const record = loginFailures.get(key);
  if (!record || record.count < MAX_FAILURES) return;

  const remaining = record.nextAllowedAt - Date.now();
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    throw new AppError(ERROR_CODES.TOO_MANY_REQUESTS, `登录尝试过于频繁，请 ${seconds} 秒后再试`);
  }
}

/**
 * 记录一次登录失败，并按次数做指数退避。
 *
 * @param key 退避键
 */
function recordFailure(key: string): void {
  const record = loginFailures.get(key) ?? { count: 0, nextAllowedAt: 0 };
  record.count += 1;

  if (record.count >= MAX_FAILURES) {
    const over = record.count - MAX_FAILURES;
    const backoff = Math.min(1000 * 2 ** over, MAX_BACKOFF_MS);
    record.nextAllowedAt = Date.now() + backoff;
  }

  loginFailures.set(key, record);
}

/**
 * 清除某个来源的失败记录（登录成功后调用）。
 *
 * @param key 退避键
 */
function clearFailures(key: string): void {
  loginFailures.delete(key);
}

/** 登录入参 */
export interface LoginInput {
  /** 明文密码 */
  password: string;
  /** 是否记住我（决定会话有效期与 Cookie 是否带 Max-Age） */
  rememberMe: boolean;
  /** 客户端 User-Agent，仅用于排查 */
  userAgent?: string | null;
  /** 客户端 IP，同时用作退避键 */
  ip?: string | null;
}

/** 登录结果 */
export interface LoginOutput {
  /** 明文 token（只在此刻存在，库里存的是哈希） */
  token: string;
  /** 会话过期时间（Unix 毫秒） */
  expiresAt: number;
  /** Cookie 的 Max-Age（秒）；null 表示会话 Cookie（关闭浏览器即失效） */
  maxAgeSeconds: number | null;
  /** 当前用户 */
  user: CurrentUser;
}

/**
 * 登录。
 *
 * 安全细节：
 * - 失败信息统一为「密码错误」，不区分「用户不存在」与「密码不对」；
 * - 未创建账户时给出明确指引（这是本地应用，说明比保密更重要）；
 * - 连续失败按指数退避，避免被脚本暴力尝试。
 *
 * @param input 登录入参
 * @returns token、过期时间与用户信息
 * @throws AppError(INVALID_PASSWORD) 密码错误
 * @throws AppError(TOO_MANY_REQUESTS) 处于退避期
 * @throws AppError(NOT_FOUND) 尚未创建账户
 */
export async function login(input: LoginInput): Promise<LoginOutput> {
  const throttleKey = input.ip ?? 'local';
  assertNotThrottled(throttleKey);

  if (userRepo.countUsers() === 0) {
    throw new AppError(ERROR_CODES.NOT_FOUND, '尚未创建账户，请先在项目目录执行 pnpm init-user');
  }

  const user = userRepo.findByUsername('local');
  if (!user) {
    recordFailure(throttleKey);
    // 与下方「密码不对」用同一个码：不让「用户不存在」这个信息泄露出去
    throw new AppError(ERROR_CODES.INVALID_PASSWORD, '密码错误');
  }

  const ok = await verifyPassword(input.password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    algo: user.passwordAlgo,
    params: parsePasswordParams(user.passwordParams),
  });

  if (!ok) {
    recordFailure(throttleKey);
    throw new AppError(ERROR_CODES.INVALID_PASSWORD, '密码错误');
  }

  clearFailures(throttleKey);

  // 会话有效期：记住我走设置里的天数，否则固定 1 天且不写 Max-Age（关浏览器即失效）
  const sessionDays = getSettings()['security.sessionDays'];
  const ttlDays = input.rememberMe ? (sessionDays === 0 ? 365 : sessionDays) : 1;
  const now = Date.now();
  const expiresAt = now + ttlDays * DAY_MS;

  const token = generateToken();
  sessionRepo.create({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    rememberMe: input.rememberMe,
    userAgent: input.userAgent ?? null,
    ip: input.ip ?? null,
  });

  userRepo.updateLastLoginAt(user.id, now);

  return {
    token,
    expiresAt,
    maxAgeSeconds: input.rememberMe ? ttlDays * 86_400 : null,
    user: toCurrentUser({ ...user, lastLoginAt: now }),
  };
}

/** 会话校验结果 */
export interface AuthenticatedContext {
  /** 当前用户 */
  user: CurrentUser;
  /** 会话 id（改密码时用于保留当前会话） */
  sessionId: string;
}

/**
 * 用 token 换取当前登录用户。
 *
 * @param token Cookie 中的明文 token
 * @returns 登录上下文；token 无效或已过期时返回 null
 */
export function authenticate(token: string | undefined): AuthenticatedContext | null {
  if (!token) return null;

  const tokenHash = hashToken(token);
  const now = Date.now();
  const session = sessionRepo.findValidByTokenHash(tokenHash, now);
  if (!session) return null;

  const user = userRepo.findById(session.userId);
  if (!user) {
    // 用户被删但会话残留（理论上被外键级联清掉了），兜底清理
    sessionRepo.deleteByTokenHash(tokenHash);
    return null;
  }

  // 节流地刷新最后活跃时间，顺带做滑动续期的基础数据
  if (now - session.lastSeenAt > TOUCH_INTERVAL_MS) {
    sessionRepo.touch(session.id, now);
  }

  return { user: toCurrentUser(user), sessionId: session.id };
}

/**
 * 登出（销毁当前会话）。
 *
 * @param token Cookie 中的明文 token
 */
export function logout(token: string | undefined): void {
  if (!token) return;
  sessionRepo.deleteByTokenHash(hashToken(token));
}

/**
 * 校验当前用户密码（用于自动锁定后的解锁）。
 *
 * @param userId 用户 id
 * @param password 明文密码
 * @returns 是否匹配
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function verifyCurrentPassword(userId: string, password: string): Promise<boolean> {
  const user = userRepo.findById(userId);
  if (!user) throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');

  return verifyPassword(password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    algo: user.passwordAlgo,
    params: parsePasswordParams(user.passwordParams),
  });
}

/**
 * 修改密码。
 *
 * 成功后**销毁该用户的其他所有会话**（当前会话保留），
 * 避免旧设备在密码已变更的情况下继续可用。
 *
 * @param params 用户 id、当前会话 id、当前密码与新密码
 * @returns 被强制下线的其他会话数量
 * @throws AppError(UNAUTHORIZED) 当前密码错误
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function changePassword(params: {
  userId: string;
  sessionId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<number> {
  const ok = await verifyCurrentPassword(params.userId, params.currentPassword);
  if (!ok) throw new AppError(ERROR_CODES.INVALID_PASSWORD, '当前密码错误');

  const hashed = await hashPassword(params.newPassword);
  userRepo.updatePassword(params.userId, hashed);

  return sessionRepo.deleteOthers(params.userId, params.sessionId);
}

/**
 * 清理过期会话（启动时与登录后顺手调用）。
 *
 * @returns 被清理的会话数量
 */
export function cleanupExpiredSessions(): number {
  return sessionRepo.deleteExpired(Date.now());
}
