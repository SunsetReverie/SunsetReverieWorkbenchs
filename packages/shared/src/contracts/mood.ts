import { z } from 'zod';
import { MOOD_KEYS } from '../constants/mood';

/**
 * 今日心情契约。
 *
 * 一天只允许一条记录，以**本地日期** `YYYY-MM-DD` 作为唯一键；
 * 重复保存视为覆盖，而不是新增第二条。
 */

/** 本地日期（`YYYY-MM-DD`） */
export const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD');
export type LocalDate = z.infer<typeof LocalDate>;

/** 心情档位 */
export const MoodKey = z.enum(MOOD_KEYS);
export type MoodKey = z.infer<typeof MoodKey>;

/** 一条心情记录 */
export const MoodEntry = z.object({
  id: z.string(),
  date: LocalDate,
  mood: MoodKey,
  /** 一句话备注；null 表示没写 */
  note: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type MoodEntry = z.infer<typeof MoodEntry>;

/** 保存今日心情（同一天重复保存会覆盖） */
export const SaveMoodInput = z.object({
  date: LocalDate,
  mood: MoodKey,
  note: z.string().trim().max(500).nullable().optional(),
});
export type SaveMoodInput = z.infer<typeof SaveMoodInput>;

/** 按日期查询的路径参数 */
export const MoodDateParam = z.object({ date: LocalDate });
export type MoodDateParam = z.infer<typeof MoodDateParam>;

/** 历史列表查询 */
export const MoodListQuery = z.object({
  from: LocalDate.optional(),
  to: LocalDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type MoodListQuery = z.infer<typeof MoodListQuery>;
