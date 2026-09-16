import { z } from 'zod';
import { PaginationQuery } from './common';

/**
 * 番茄钟契约。
 *
 * 表结构见 docs/数据库设计.md §2.7，接口见 docs/API接口清单.md §3.9。
 *
 * **计时状态在客户端，服务端只做「会话记账」。**
 * 这样即使服务重启或网络中断，计时也不会错乱 —— 服务端一旦持有计时器，
 * 就得处理「重启后补时」，而补时的依据（进程死了多久）根本不可靠。
 */

/** 阶段 */
export const POMODORO_PHASES = ['focus', 'short_break', 'long_break'] as const;

/** 阶段枚举 */
export const PomodoroPhase = z.enum(POMODORO_PHASES);
export type PomodoroPhase = z.infer<typeof PomodoroPhase>;

/** 一次番茄会话 */
export const PomodoroSession = z.object({
  id: z.string(),
  /** 关联任务；null 表示「自由专注」 */
  todoId: z.string().nullable(),
  /** 任务标题快照（关联任务改名后历史不失真） */
  taskLabel: z.string().nullable(),
  phase: PomodoroPhase,
  /** 计划时长（秒） */
  plannedSeconds: z.number().int().nonnegative(),
  /** 实际专注秒数 */
  actualSeconds: z.number().int().nonnegative(),
  startedAt: z.number().int(),
  /** null 表示尚未结束 */
  endedAt: z.number().int().nullable(),
  /** 是否完整走完 */
  completed: z.boolean(),
  /** 是否被手动重置 / 跳过 */
  interrupted: z.boolean(),
  createdAt: z.number().int(),
});
export type PomodoroSession = z.infer<typeof PomodoroSession>;

/** 创建会话（阶段开始时） */
export const CreateSessionInput = z.object({
  todoId: z.string().max(64).nullable().optional(),
  phase: PomodoroPhase,
  plannedSeconds: z
    .number()
    .int()
    .min(1)
    .max(4 * 60 * 60),
  /**
   * 开始时刻。
   *
   * 允许客户端指定而不是一律取服务端时间：客户端可能离线跑了一段，
   * 恢复后补记账。上限由服务端校验（不能是未来、也不能太久以前）。
   */
  startedAt: z.number().int(),
  taskLabel: z.string().trim().max(200).nullable().optional(),
});
export type CreateSessionInput = z.infer<typeof CreateSessionInput>;

/** 更新会话（结束时） */
export const UpdateSessionInput = z.object({
  endedAt: z.number().int(),
  actualSeconds: z.number().int().nonnegative(),
  completed: z.boolean(),
  interrupted: z.boolean(),
});
export type UpdateSessionInput = z.infer<typeof UpdateSessionInput>;

/** 会话列表查询 */
export const SessionListQuery = PaginationQuery.extend({
  /** 指定某一天（本地日期，`YYYY-MM-DD`） */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** 起始时间（Unix 毫秒） */
  from: z.coerce.number().int().optional(),
  /** 结束时间（Unix 毫秒） */
  to: z.coerce.number().int().optional(),
  todoId: z.string().max(64).optional(),
  /** 只看专注阶段（默认返回全部阶段） */
  focusOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((value) => value === true || value === 'true' || value === '1')
    .optional(),
});
export type SessionListQuery = z.infer<typeof SessionListQuery>;

/** 统计区间 */
export const StatsRange = z.enum(['today', 'week', 'month']);
export type StatsRange = z.infer<typeof StatsRange>;

/** 统计查询 */
export const StatsQuery = z.object({
  range: StatsRange.default('today'),
});
export type StatsQuery = z.infer<typeof StatsQuery>;

/**
 * 统计结果。
 *
 * 口径来自 docs/数据库设计.md §2.7，**逐条固定**：
 * 专注时长与番茄数都只计 `phase='focus' AND completed=1`；
 * 完成率的分母是「完成 + 中断」；按天的聚合一律走本地时区。
 */
export const PomodoroStats = z.object({
  range: StatsRange,
  /** 完成的番茄数 */
  doneCount: z.number().int().nonnegative(),
  /** 专注总秒数（中断的不计入） */
  focusSeconds: z.number().int().nonnegative(),
  /** 完成率（0~100 的整数） */
  completionRate: z.number().int().min(0).max(100),
  /** 连续专注天数 */
  streakDays: z.number().int().nonnegative(),
  /** 区间内按本地日的汇总（缺失的日期不会补零，由前端按需补） */
  byDay: z.array(
    z.object({
      dateKey: z.string(),
      focusSeconds: z.number().int().nonnegative(),
      doneCount: z.number().int().nonnegative(),
    }),
  ),
  /** 区间内的会话记录（按开始时间倒序） */
  records: z.array(PomodoroSession),
});
export type PomodoroStats = z.infer<typeof PomodoroStats>;

/**
 * 本周专注（仪表盘卡片）。
 *
 * 单独一个接口而不是从 `/pomodoro/stats?range=week` 拼：
 * 仪表盘要的是「本周 vs 上周」的环比，而统计接口只返回区间内数据，
 * 拿不到上一周的总量。让前端发两个请求再自己减，不如服务端一次给全。
 */
export const WeeklyFocus = z.object({
  /** 本周（最近 7 个本地日）专注秒数 */
  seconds: z.number().int().nonnegative(),
  /** 上周同期秒数 */
  previousSeconds: z.number().int().nonnegative(),
  /** 环比变化百分比；上周为 0 时为 0 */
  deltaPercent: z.number().int(),
  /** 固定 7 项，按日期升序；没有记录的日期已补零 */
  days: z.array(
    z.object({
      dateKey: z.string(),
      focusSeconds: z.number().int().nonnegative(),
    }),
  ),
});
export type WeeklyFocus = z.infer<typeof WeeklyFocus>;

/**
 * 正在进行的计时状态（持久化到 `settings['pomodoro.runningSession']`）。
 *
 * 存它的唯一目的是**刷新后能接上**。字段与 core 的 `TimerState` 对齐，
 * 并额外带上轮次信息 —— 否则刷新后「第 2 轮第 3 个」会退回「第 1 轮第 1 个」。
 *
 * 刻意**不存「剩余多少秒」**：那个数字一旦落盘就开始过期，
 * 恢复时读到的必然是错的。只存起点与暂停时长，剩余量现算。
 */
export const RunningSession = z.object({
  /** 服务端会话 id；用于结束时 PATCH */
  sessionId: z.string(),
  phase: PomodoroPhase,
  plannedSeconds: z.number().int().nonnegative(),
  /** 开始时刻（Unix 毫秒） */
  startedAt: z.number().int(),
  /** 累计暂停时长（毫秒） */
  pausedTotalMs: z.number().int().nonnegative(),
  /** 暂停开始时刻；未暂停为 null */
  pausedAt: z.number().int().nullable(),
  todoId: z.string().nullable(),
  taskLabel: z.string().nullable(),
  /** 本轮内已完成的专注个数 */
  focusInCycle: z.number().int().nonnegative(),
  /** 第几轮 */
  cycleIndex: z.number().int().positive(),
});
export type RunningSession = z.infer<typeof RunningSession>;
