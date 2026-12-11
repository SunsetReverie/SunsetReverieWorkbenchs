import { formatLocalDate, isValidLocalDate } from '@workbench/core';
import {
  MOOD_KEYS,
  type MoodEntry,
  type MoodKey,
  type MoodListQuery,
  type SaveMoodInput,
} from '@workbench/shared';
import { errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as moodRepo from '../repositories/mood.repo';

/**
 * 今日心情服务。
 *
 * 日期一律由调用方给出 `YYYY-MM-DD`（前端按本地时区生成），
 * 服务端不猜用户时区；同一天重复保存是覆盖，历史里始终只有一条。
 */

/**
 * 行 → DTO。
 *
 * @param row 数据库行
 * @returns 对外记录
 */
function toDto(row: moodRepo.MoodRow): MoodEntry {
  const mood = MOOD_KEYS.includes(row.mood as MoodKey) ? (row.mood as MoodKey) : 'okay';
  return {
    id: row.id,
    date: row.date,
    mood,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 按日期取一条记录。
 *
 * @param date 本地日期
 * @returns 记录或 null
 */
export function getByDate(date: string): MoodEntry | null {
  if (!isValidLocalDate(date)) throw errors.validation('日期格式应为 YYYY-MM-DD');
  const row = moodRepo.findByDate(date);
  return row ? toDto(row) : null;
}

/**
 * 服务端当天的记录（按服务器本地日期）。
 *
 * @returns 记录或 null
 */
export function today(): MoodEntry | null {
  return getByDate(formatLocalDate(new Date()));
}

/**
 * 保存心情；同一天覆盖。
 *
 * @param input 保存入参
 * @returns 保存后的记录
 */
export function save(input: SaveMoodInput): MoodEntry {
  if (!isValidLocalDate(input.date)) throw errors.validation('日期格式应为 YYYY-MM-DD');
  if (!MOOD_KEYS.includes(input.mood)) throw errors.validation('心情档位不合法');

  const now = Date.now();
  const existing = moodRepo.findByDate(input.date);
  const note = input.note?.trim() || null;

  moodRepo.upsert({
    id: existing?.id ?? ulid(),
    date: input.date,
    mood: input.mood,
    note,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });

  const saved = moodRepo.findByDate(input.date);
  if (!saved) throw errors.notFound('心情记录');
  return toDto(saved);
}

/**
 * 历史列表。
 *
 * @param query 日期区间与条数
 * @returns 记录列表（日期倒序）
 */
export function list(query: MoodListQuery): MoodEntry[] {
  if (query.from && !isValidLocalDate(query.from)) throw errors.validation('起始日期格式不正确');
  if (query.to && !isValidLocalDate(query.to)) throw errors.validation('结束日期格式不正确');

  return moodRepo.list({ from: query.from, to: query.to, limit: query.limit }).map(toDto);
}
