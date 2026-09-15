import { and, eq, gt, lt, ne } from 'drizzle-orm';
import { getDb } from '../db';
import { sessions } from '../db/schema';
import { ulid } from '../lib/ulid';

/**
 * 会话仓储。
 *
 * 安全约定：**数据库里只存 token 的 sha256**，不存明文。
 * 即使 data/app.db 被拷走，也无法据此伪造出可用会话。
 */

/** 会话行 */
export interface SessionRow {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: number;
  rememberMe: boolean;
  lastSeenAt: number;
  userAgent: string | null;
  ip: string | null;
  createdAt: number;
}

/** 创建会话的入参 */
export interface CreateSessionInput {
  userId: string;
  tokenHash: string;
  expiresAt: number;
  rememberMe: boolean;
  userAgent?: string | null;
  ip?: string | null;
}

/**
 * 创建会话。
 *
 * @param input 会话字段
 * @returns 新建的会话行
 */
export function create(input: CreateSessionInput): SessionRow {
  const now = Date.now();
  const row: SessionRow = {
    id: ulid(now),
    userId: input.userId,
    tokenHash: input.tokenHash,
    expiresAt: input.expiresAt,
    rememberMe: input.rememberMe,
    lastSeenAt: now,
    userAgent: input.userAgent ?? null,
    ip: input.ip ?? null,
    createdAt: now,
  };

  getDb().insert(sessions).values(row).run();
  return row;
}

/**
 * 按 token 哈希查找**未过期**的会话。
 *
 * 过期判断放在 SQL 里而不是取回来再比：避免为已过期会话多读一行。
 *
 * @param tokenHash token 的 sha256（hex）
 * @param now 当前时间（Unix 毫秒）
 * @returns 会话行；不存在或已过期时返回 null
 */
export function findValidByTokenHash(tokenHash: string, now: number): SessionRow | null {
  const rows = getDb()
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1)
    .all();
  return rows[0] ?? null;
}

/**
 * 刷新会话的最后活跃时间。
 *
 * @param id 会话 id
 * @param at 时间（Unix 毫秒）
 */
export function touch(id: string, at: number): void {
  getDb().update(sessions).set({ lastSeenAt: at }).where(eq(sessions.id, id)).run();
}

/**
 * 删除指定会话（登出）。
 *
 * @param tokenHash token 的 sha256
 */
export function deleteByTokenHash(tokenHash: string): void {
  getDb().delete(sessions).where(eq(sessions.tokenHash, tokenHash)).run();
}

/**
 * 删除某个用户的全部会话。
 *
 * @param userId 用户 id
 */
export function deleteByUserId(userId: string): void {
  getDb().delete(sessions).where(eq(sessions.userId, userId)).run();
}

/**
 * 删除某个用户除指定会话外的全部会话。
 *
 * 用于「修改密码后强制其他设备下线」—— 当前这次登录保留，避免用户被自己踢出去。
 *
 * @param userId 用户 id
 * @param keepSessionId 要保留的会话 id
 * @returns 被删除的会话数量
 */
export function deleteOthers(userId: string, keepSessionId: string): number {
  const result = getDb()
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)))
    .run();
  return Number(result.changes);
}

/**
 * 清理已过期的会话。
 *
 * @param now 当前时间（Unix 毫秒）
 * @returns 被清理的会话数量
 */
export function deleteExpired(now: number): number {
  const result = getDb().delete(sessions).where(lt(sessions.expiresAt, now)).run();
  return Number(result.changes);
}
