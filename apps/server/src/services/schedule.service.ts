import { compareLocalDates, isValidLocalDate, validateScheduleWindow } from '@workbench/core';
import { SCHEDULE_TYPES, type ScheduleType } from '@workbench/shared';
import type {
  CreateScheduleInput,
  ScheduleEntry,
  ScheduleListQuery,
  UpdateScheduleInput,
} from '@workbench/shared';
import { errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as scheduleRepo from '../repositories/schedule.repo';

/**
 * 日程服务。
 *
 * 日期与时刻都由调用方按本地时区给出；服务端只校验格式与先后关系，
 * 不替用户猜时区，也不把 `HH:mm` 转成绝对时间戳。
 */

/** 日程的内容字段（不含 id 与审计字段） */
interface ScheduleFields {
  title: string;
  type: ScheduleType;
  date: string;
  startTime: string | null;
  endTime: string | null;
  note: string;
}

/**
 * 行 → DTO。
 *
 * @param row 数据库行
 * @returns 对外记录
 */
function toDto(row: scheduleRepo.ScheduleRow): ScheduleEntry {
  return {
    id: row.id,
    title: row.title,
    type: SCHEDULE_TYPES.includes(row.type as ScheduleType) ? (row.type as ScheduleType) : 'other',
    date: row.date,
    startTime: row.startTime,
    endTime: row.endTime,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** 空串按「未指定时刻」处理，兼容表单清空后的提交 */
function normalizeTime(value: string | null | undefined): string | null {
  return value || null;
}

/**
 * 校验内容字段。
 *
 * @param fields 待校验字段
 */
function validateFields(fields: ScheduleFields): void {
  if (!SCHEDULE_TYPES.includes(fields.type)) throw errors.validation('日程类型不合法');
  if (!isValidLocalDate(fields.date)) throw errors.validation('日期格式应为 YYYY-MM-DD');
  if (!validateScheduleWindow(fields.startTime, fields.endTime)) {
    throw errors.validation('日程时间不合法：结束时间需晚于开始时间');
  }
}

/**
 * 取一条日程，不存在则抛 404。
 *
 * @param id 日程 id
 * @returns 记录行
 */
function requireRow(id: string): scheduleRepo.ScheduleRow {
  const row = scheduleRepo.findById(id);
  if (!row) throw errors.notFound('日程');
  return row;
}

/**
 * 新建日程。
 *
 * @param input 新建入参
 * @returns 新建后的日程
 */
export function create(input: CreateScheduleInput): ScheduleEntry {
  const fields: ScheduleFields = {
    title: input.title.trim(),
    type: input.type,
    date: input.date,
    startTime: normalizeTime(input.startTime),
    endTime: normalizeTime(input.endTime),
    note: input.note?.trim() ?? '',
  };
  validateFields(fields);

  const now = Date.now();
  const id = ulid();
  scheduleRepo.create({ id, ...fields, createdAt: now, updatedAt: now });
  const created = scheduleRepo.findById(id);
  if (!created) throw errors.notFound('日程');
  return toDto(created);
}

/**
 * 按 id 取日程。
 *
 * @param id 日程 id
 * @returns 日程
 */
export function getById(id: string): ScheduleEntry {
  return toDto(requireRow(id));
}

/**
 * 局部更新日程；未提交的字段保持原值。
 *
 * @param id 日程 id
 * @param input 更新入参
 * @returns 更新后的日程
 */
export function update(id: string, input: UpdateScheduleInput): ScheduleEntry {
  const existing = requireRow(id);
  const fields: ScheduleFields = {
    title: input.title?.trim() ?? existing.title,
    type: input.type ?? (existing.type as ScheduleType),
    date: input.date ?? existing.date,
    startTime: input.startTime === undefined ? existing.startTime : normalizeTime(input.startTime),
    endTime: input.endTime === undefined ? existing.endTime : normalizeTime(input.endTime),
    note: input.note?.trim() ?? existing.note,
  };
  validateFields(fields);

  scheduleRepo.update({ ...fields, id, createdAt: existing.createdAt, updatedAt: Date.now() });
  return toDto(requireRow(id));
}

/**
 * 删除日程。
 *
 * @param id 日程 id
 */
export function remove(id: string): void {
  requireRow(id);
  scheduleRepo.remove(id);
}

/**
 * 日程列表。
 *
 * @param query 日期区间与条数
 * @returns 日程列表（日期倒序）
 */
export function list(query: ScheduleListQuery): ScheduleEntry[] {
  if (query.from && !isValidLocalDate(query.from)) throw errors.validation('起始日期格式不正确');
  if (query.to && !isValidLocalDate(query.to)) throw errors.validation('结束日期格式不正确');
  if (query.from && query.to && compareLocalDates(query.from, query.to) > 0) {
    throw errors.validation('起始日期不能晚于结束日期');
  }

  return scheduleRepo.list({ from: query.from, to: query.to, limit: query.limit }).map(toDto);
}
