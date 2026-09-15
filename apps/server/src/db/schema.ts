import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Drizzle schema（TS 声明式）。
 *
 * 与 `migrations/*.sql` 是**同一份结构的两种表达**：
 * - 迁移文件负责「怎么改」—— 由自研 runner 执行，是运行时的真相；
 * - 本文件负责「是什么」—— 给查询提供类型，由 `drizzle-kit generate` 产出下一个迁移。
 *
 * ⚠️ 改结构必须两边同步：先改这里，跑 `pnpm db:generate` 产出迁移，再执行迁移。
 *
 * 全局约定（见 docs/数据库设计.md §1）：
 *   主键 TEXT + ULID · 时间 INTEGER（Unix 毫秒 UTC）· 布尔 INTEGER 0/1 · 枚举 TEXT
 */

/** 用户（单用户模式，保留表结构以便未来扩展） */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  /** scrypt 派生结果（hex） */
  passwordHash: text('password_hash').notNull(),
  /** 随机盐（hex） */
  passwordSalt: text('password_salt').notNull(),
  /** 算法标识，便于将来迁移 */
  passwordAlgo: text('password_algo').notNull().default('scrypt'),
  /** JSON：{ N, r, p, keylen }，按用户存储，升级成本参数不影响旧密码 */
  passwordParams: text('password_params').notNull(),
  displayName: text('display_name'),
  /** 头像占位文字（设计稿为单字母） */
  avatarText: text('avatar_text'),
  lastLoginAt: integer('last_login_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** 登录会话 */
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** 只存 token 的 sha256：库泄露也无法伪造会话 */
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at').notNull(),
  rememberMe: integer('remember_me', { mode: 'boolean' }).notNull().default(false),
  lastSeenAt: integer('last_seen_at').notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: integer('created_at').notNull(),
});

/** 设置（通用 KV，值一律 JSON 字符串） */
export const settings = sqliteTable('settings', {
  /** 点号路径键，如 appearance.theme */
  key: text('key').primaryKey(),
  /** JSON 字符串化的值 */
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** 所有表类型（供 `drizzle({ schema })` 使用） */
export const schema = { users, sessions, settings };
