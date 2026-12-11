import { z } from 'zod';
import { LocalDate } from './mood';
import { SCHEDULE_TYPES } from '../constants/schedule';

/**
 * 日程契约。
 *
 * 日程是单日事件：以**本地日期** `YYYY-MM-DD` 归属，起止时刻是每天重复的
 * `HH:mm`，不是绝对时间戳。跨时区同步时不会把「明天 9 点」错算成另一天。
 */

/** 本地时刻（`HH:mm`，24 小时制，小时补零） */
export const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式应为 HH:mm');
export type LocalTime = z.infer<typeof LocalTime>;

/** 日程类型 */
export const ScheduleTypeSchema = z.enum(SCHEDULE_TYPES);
export type ScheduleType = z.infer<typeof ScheduleTypeSchema>;

/** 一条日程 */
export const ScheduleEntry = z.object({
  id: z.string(),
  title: z.string(),
  type: ScheduleTypeSchema,
  date: LocalDate,
  /** null 表示未指定时刻（全天日程） */
  startTime: LocalTime.nullable(),
  endTime: LocalTime.nullable(),
  note: z.string(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ScheduleEntry = z.infer<typeof ScheduleEntry>;

/** 新建日程 */
export const CreateScheduleInput = z.object({
  title: z.string().trim().min(1).max(100),
  type: ScheduleTypeSchema.default('other'),
  date: LocalDate,
  startTime: LocalTime.nullable().optional(),
  endTime: LocalTime.nullable().optional(),
  note: z.string().trim().max(1000).optional(),
});
export type CreateScheduleInput = z.infer<typeof CreateScheduleInput>;

/** 局部更新日程（只提交要改的字段） */
export const UpdateScheduleInput = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  type: ScheduleTypeSchema.optional(),
  date: LocalDate.optional(),
  startTime: LocalTime.nullable().optional(),
  endTime: LocalTime.nullable().optional(),
  note: z.string().trim().max(1000).optional(),
});
export type UpdateScheduleInput = z.infer<typeof UpdateScheduleInput>;

/** 日程 id 路径参数 */
export const ScheduleIdParam = z.object({ id: z.string().min(1) });
export type ScheduleIdParam = z.infer<typeof ScheduleIdParam>;

/** 日程列表查询（按本地日期区间过滤） */
export const ScheduleListQuery = z.object({
  from: LocalDate.optional(),
  to: LocalDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ScheduleListQuery = z.infer<typeof ScheduleListQuery>;
