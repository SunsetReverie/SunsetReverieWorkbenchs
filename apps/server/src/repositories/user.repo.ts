import { eq, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { users } from '../db/schema';
import { ulid } from '../lib/ulid';

/**
 * 用户仓储。
 *
 * 约定（PLAN §3.1 的「ORM 对冲」）：仓储只返回**普通对象**，
 * 不向调用方泄漏 Drizzle 的查询构造器或表类型。
 * 这样将来若要把驱动换成别的实现，改动范围就是本目录。
 */

/** 用户行（与 users 表一一对应，字段用 camelCase） */
export interface UserRow {
  id: string;
  username: string;
  passwordHash: string;
  passwordSalt: string;
  passwordAlgo: string;
  passwordParams: string;
  displayName: string | null;
  avatarText: string | null;
  /** 图片头像的存储相对路径（相对 uploads）；null 表示未设置 */
  avatarUrl: string | null;
  /** 恢复码哈希三件套（与密码同结构）；未设置时为 null */
  recoveryHash: string | null;
  recoverySalt: string | null;
  recoveryAlgo: string | null;
  recoveryParams: string | null;
  /** 恢复码生成时间（Unix 毫秒）；未设置时为 null */
  recoveryCreatedAt: number | null;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** 创建用户的入参 */
export interface CreateUserInput {
  username: string;
  passwordHash: string;
  passwordSalt: string;
  passwordAlgo: string;
  passwordParams: string;
  displayName?: string | null;
  avatarText?: string | null;
  avatarUrl?: string | null;
}

/**
 * 用户表总行数。
 *
 * @returns 用户数（单用户模式下为 0 或 1）
 */
export function countUsers(): number {
  const rows = getDb()
    .select({ total: sql<number>`count(*)` })
    .from(users)
    .all();
  return rows[0]?.total ?? 0;
}

/**
 * 按用户名查找用户。
 *
 * @param username 用户名
 * @returns 用户行；不存在时返回 null
 */
export function findByUsername(username: string): UserRow | null {
  const rows = getDb().select().from(users).where(eq(users.username, username)).limit(1).all();
  return rows[0] ?? null;
}

/**
 * 按 id 查找用户。
 *
 * @param id 用户 id（ULID）
 * @returns 用户行；不存在时返回 null
 */
export function findById(id: string): UserRow | null {
  const rows = getDb().select().from(users).where(eq(users.id, id)).limit(1).all();
  return rows[0] ?? null;
}

/**
 * 创建用户。
 *
 * @param input 用户字段
 * @returns 新建的用户行
 * @throws 用户名重复时抛出（由唯一约束保证）
 */
export function create(input: CreateUserInput): UserRow {
  const now = Date.now();
  const row: UserRow = {
    id: ulid(now),
    username: input.username,
    passwordHash: input.passwordHash,
    passwordSalt: input.passwordSalt,
    passwordAlgo: input.passwordAlgo,
    passwordParams: input.passwordParams,
    displayName: input.displayName ?? null,
    avatarText: input.avatarText ?? null,
    avatarUrl: input.avatarUrl ?? null,
    recoveryHash: null,
    recoverySalt: null,
    recoveryAlgo: null,
    recoveryParams: null,
    recoveryCreatedAt: null,
    lastLoginAt: null,
    createdAt: now,
    updatedAt: now,
  };

  getDb().insert(users).values(row).run();
  return row;
}

/**
 * 更新最后登录时间。
 *
 * @param id 用户 id
 * @param at 登录时间（Unix 毫秒）
 */
export function updateLastLoginAt(id: string, at: number): void {
  getDb().update(users).set({ lastLoginAt: at, updatedAt: at }).where(eq(users.id, id)).run();
}

/**
 * 更新密码哈希。
 *
 * @param id 用户 id
 * @param password 新的哈希、盐、算法与参数
 */
export function updatePassword(
  id: string,
  password: { hash: string; salt: string; algo: string; params: unknown },
): void {
  const now = Date.now();
  getDb()
    .update(users)
    .set({
      passwordHash: password.hash,
      passwordSalt: password.salt,
      passwordAlgo: password.algo,
      passwordParams: JSON.stringify(password.params),
      updatedAt: now,
    })
    .where(eq(users.id, id))
    .run();
}

/**
 * 写入或清除恢复码。
 *
 * 一个方法承担「设置」与「清除」两种语义：传哈希即设置，传 null 即清除
 * （重置密码成功后调用）—— 分成两个方法会让「忘记清除」这类疏漏更容易发生。
 *
 * @param id 用户 id
 * @param code 新的恢复码哈希；null 表示清除（一次性使用后）
 */
export function updateRecoveryCode(
  id: string,
  code: { hash: string; salt: string; algo: string; params: unknown } | null,
): void {
  const now = Date.now();
  getDb()
    .update(users)
    .set({
      recoveryHash: code?.hash ?? null,
      recoverySalt: code?.salt ?? null,
      recoveryAlgo: code?.algo ?? null,
      recoveryParams: code ? JSON.stringify(code.params) : null,
      recoveryCreatedAt: code ? now : null,
      updatedAt: now,
    })
    .where(eq(users.id, id))
    .run();
}

/**
 * 更新展示信息。
 *
 * @param id 用户 id
 * @param patch 要更新的字段（avatarUrl 为图片头像的存储相对路径）
 */
export function updateProfile(
  id: string,
  patch: { displayName?: string | null; avatarText?: string | null; avatarUrl?: string | null },
): void {
  getDb()
    .update(users)
    .set({ ...patch, updatedAt: Date.now() })
    .where(eq(users.id, id))
    .run();
}
