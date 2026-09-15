import { eq } from 'drizzle-orm';
import { getDb } from '../db';
import { settings } from '../db/schema';

/**
 * 设置仓储（通用 KV）。
 *
 * 值一律以 **JSON 字符串**存储，因此布尔、数字、枚举都能原样往返。
 * 键名是点号路径（appearance.theme），默认值与校验由
 * `@workbench/shared` 的 SettingsSchema 负责 —— 这里只做读写。
 */

/** 设置行 */
export interface SettingRow {
  key: string;
  value: string;
  updatedAt: number;
}

/**
 * 读取全部设置项。
 *
 * @returns 键值对数组（未做默认值填充，那是 service 层的事）
 */
export function readAll(): SettingRow[] {
  return getDb().select().from(settings).all();
}

/**
 * 读取单个设置项。
 *
 * @param key 设置键（点号路径）
 * @returns 原始 JSON 字符串；不存在时返回 null
 */
export function readOne(key: string): string | null {
  const rows = getDb().select().from(settings).where(eq(settings.key, key)).limit(1).all();
  return rows[0]?.value ?? null;
}

/**
 * 批量写入设置项（存在则更新，不存在则插入）。
 *
 * 用 `onConflictDoUpdate` 做 upsert，而不是「先查再决定插还是改」——
 * 后者在两次操作之间可能被其他写入插入，产生重复键错误。
 *
 * @param entries 键 → 值（值会被 JSON 序列化）
 * @param now 写入时间（Unix 毫秒）
 * @returns 写入的键数量
 */
export function upsertMany(entries: Record<string, unknown>, now: number): number {
  const keys = Object.keys(entries);
  if (keys.length === 0) return 0;

  const db = getDb();
  for (const key of keys) {
    const value = JSON.stringify(entries[key]);
    db.insert(settings)
      .values({ key, value, updatedAt: now })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value, updatedAt: now },
      })
      .run();
  }

  return keys.length;
}

/**
 * 删除单个设置项（回退到默认值）。
 *
 * @param key 设置键
 * @returns 是否确实删掉了一行
 */
export function remove(key: string): boolean {
  const result = getDb().delete(settings).where(eq(settings.key, key)).run();
  return Number(result.changes) > 0;
}
