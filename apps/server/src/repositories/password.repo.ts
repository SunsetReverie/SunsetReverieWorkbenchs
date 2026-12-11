import { desc, eq } from 'drizzle-orm';
import { getDb } from '../db';
import { passwordEntries } from '../db/schema';

/** 密码仓储：只负责 SQL，不含业务校验。 */

/** 密码记录行 */
export type PasswordRow = typeof passwordEntries.$inferSelect;

/** 密码写入行 */
export type PasswordInsert = typeof passwordEntries.$inferInsert;

/**
 * 按 id 查一条记录。
 *
 * @param id 记录 id
 * @returns 记录行；不存在为 null
 */
export function findById(id: string): PasswordRow | null {
  return (
    getDb().select().from(passwordEntries).where(eq(passwordEntries.id, id)).limit(1).all()[0] ??
    null
  );
}

/**
 * 按更新时间倒序列出全部记录。
 *
 * 关键词与分类筛选放在服务层做：个人规模数据量很小，
 * 而「标题 / 账号 / 网址 / 备注」四列的模糊匹配在 JS 里更容易保持一致口径。
 *
 * @returns 记录行
 */
export function list(): PasswordRow[] {
  return getDb()
    .select()
    .from(passwordEntries)
    .orderBy(desc(passwordEntries.updatedAt), desc(passwordEntries.createdAt))
    .all();
}

/**
 * 新增记录。
 *
 * @param row 写入行
 */
export function create(row: PasswordInsert): void {
  getDb().insert(passwordEntries).values(row).run();
}

/**
 * 更新记录（不覆盖 id 与 createdAt）。
 *
 * @param row 写入行，id 用于定位
 */
export function update(row: PasswordInsert): void {
  getDb()
    .update(passwordEntries)
    .set({
      title: row.title,
      username: row.username,
      password: row.password,
      category: row.category,
      website: row.website,
      note: row.note,
      updatedAt: row.updatedAt,
    })
    .where(eq(passwordEntries.id, row.id))
    .run();
}

/**
 * 删除记录。
 *
 * @param id 记录 id
 */
export function remove(id: string): void {
  getDb().delete(passwordEntries).where(eq(passwordEntries.id, id)).run();
}
