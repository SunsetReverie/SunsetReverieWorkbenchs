import { DAY_MS, startOfLocalDay, summarizePomodoro, type PomodoroRecord } from '@workbench/core';
import {
  ERROR_CODES,
  type CreateSessionInput,
  type Paginated,
  type PomodoroSession,
  type PomodoroStats,
  type SessionListQuery,
  type StatsRange,
  type UpdateSessionInput,
} from '@workbench/shared';
import { AppError, errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as pomodoroRepo from '../repositories/pomodoro.repo';
import * as todoRepo from '../repositories/todo.repo';

/**
 * 番茄钟服务（会话记账）。
 *
 * ⚠️ 服务端**不持有计时器**。计时在客户端，服务端只在三个阶段落库：
 * 开始（POST）、结束（PATCH）、查询统计。这样服务重启、网络中断、
 * 页面刷新都不会影响计时 —— 一旦服务端持有计时器，就不得不回答
 * 「进程死了 3 分钟，这 3 分钟算不算专注」，而那个问题没有可靠答案。
 */

/** 允许客户端时间超前服务端的容差（时钟偏差） */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** 最多接受多久以前的 `startedAt`（离线补记账的窗口） */
const MAX_BACKDATE_MS = 7 * DAY_MS;

/** 判定「陈旧开放会话」的额外宽限：超过计划时长这么久仍未收尾就算遗留 */
const STALE_GRACE_MS = 60 * 60 * 1000;

/** 连续天数的回看窗口（半年足够覆盖任何合理 streak） */
const STREAK_WINDOW_DAYS = 180;

/**
 * 会话行 → DTO。
 *
 * @param row 会话行
 * @returns 对外的会话对象
 */
function toDto(row: pomodoroRepo.SessionRow): PomodoroSession {
  return {
    id: row.id,
    todoId: row.todoId,
    taskLabel: row.taskLabel,
    // phase 在库里是自由文本，对外收窄为枚举；非法值按 focus 处理
    phase: row.phase === 'short_break' || row.phase === 'long_break' ? row.phase : 'focus',
    plannedSeconds: row.plannedSeconds,
    actualSeconds: row.actualSeconds,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    completed: row.completed,
    interrupted: row.interrupted,
    createdAt: row.createdAt,
  };
}

/**
 * 把会话行转成 core 统计函数需要的形状。
 *
 * @param rows 会话行
 * @returns 统计用记录
 */
function toRecords(rows: readonly pomodoroRepo.SessionRow[]): PomodoroRecord[] {
  return rows.map((row) => ({
    phase: row.phase,
    actualSeconds: row.actualSeconds,
    completed: row.completed,
    interrupted: row.interrupted,
    startedAt: row.startedAt,
  }));
}

/**
 * 计算统计区间的边界（**本地时区**）。
 *
 * `week` 与 `month` 都用「最近 N 天（含今天）」而不是自然周 / 自然月：
 * 自然周在周一早上会只剩一天的数据，柱状图会突然塌成一根，
 * 看起来像数据丢了。滑动窗口永远给满 7 根柱子。
 *
 * @param range 区间
 * @param now 当前时间
 * @returns 起止时刻（半开区间 [from, to)）
 */
function rangeBounds(range: StatsRange, now: number): { from: number; to: number } {
  const todayStart = startOfLocalDay(now);
  const days = range === 'today' ? 1 : range === 'week' ? 7 : 30;
  return { from: todayStart - (days - 1) * DAY_MS, to: todayStart + DAY_MS };
}

/**
 * 收抬陈旧的开放会话。
 *
 * 应用被强杀会留下 `ended_at IS NULL` 的记录。它们既不完成也不中断，
 * 会永久留在库里被反复统计。这里把它们标记为中断 ——
 * 这比默认成「完成」诚实：我们**不知道**它有没有走完，
 * 而按口径「不确定就不计入时长」正是为此设计的。
 *
 * 只在创建新会话时顺手做一次，不额外起定时任务。
 *
 * @param now 当前时间
 * @returns 收抬的条数
 */
function reapStaleSessions(now: number): number {
  const stale = pomodoroRepo.listStaleOpen(now - STALE_GRACE_MS);
  let reaped = 0;

  for (const row of stale) {
    // 实际时长按「计划时长」封顶：一个计划 25 分钟、开启了 3 小时的会话，
    // 真实专注时长不可能是 3 小时（它早就该结束了）
    const actual = Math.min(row.plannedSeconds, Math.round((now - row.startedAt) / 1000));

    pomodoroRepo.update(row.id, {
      endedAt: row.startedAt + actual * 1000,
      actualSeconds: actual,
      completed: false,
      interrupted: true,
    });
    reaped += 1;
  }

  return reaped;
}

/**
 * 分页查询会话列表。
 *
 * @param query 查询参数
 * @returns 分页结果
 */
export function listSessions(query: SessionListQuery): Paginated<PomodoroSession> {
  const now = Date.now();

  let from: number | undefined;
  let to: number | undefined;

  if (query.date) {
    // `date` 是**本地日期**，因此边界要用本地零点算，不能 `Date.parse`
    // （后者会把 `2026-09-16` 解析成 UTC 零点，对 UTC+8 来说差了 8 小时）
    const [year, month, day] = query.date.split('-').map(Number);
    const localMidnight = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).getTime();
    from = localMidnight;
    to = localMidnight + DAY_MS;
  } else {
    // 默认返回今日
    const bounds = rangeBounds('today', now);
    from = bounds.from;
    to = bounds.to;
  }

  if (query.from !== undefined) from = query.from;
  if (query.to !== undefined) to = query.to;

  const { rows, total } = pomodoroRepo.listByRange({
    from,
    to,
    ...(query.todoId ? { todoId: query.todoId } : {}),
    ...(query.focusOnly ? { focusOnly: true } : {}),
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  });

  return { list: rows.map(toDto), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 创建会话（阶段开始时）。
 *
 * @param input 创建入参
 * @returns 新建的会话
 * @throws AppError(VALIDATION_FAILED) 开始时间越界
 * @throws AppError(NOT_FOUND) 关联的任务不存在
 */
export function createSession(input: CreateSessionInput): PomodoroSession {
  const now = Date.now();

  // 时间来自客户端，必须校验：未来时间会让「今日统计」凭空多出记录，
  // 而过于久远的时间会把历史数据搅乱
  if (input.startedAt > now + CLOCK_SKEW_MS) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, '开始时间不能晚于当前时间');
  }
  if (input.startedAt < now - MAX_BACKDATE_MS) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, '开始时间过于久远');
  }

  let taskLabel = input.taskLabel ?? null;

  if (input.todoId) {
    const todo = todoRepo.findById(input.todoId);
    if (!todo) throw errors.notFound('关联的任务');
    // 快照标题：存下来之后，任务改名不会篡改历史记录里的「在做什么」
    taskLabel = input.taskLabel ?? todo.title;
  }

  // 顺手收抬上一次崩溃留下的开放会话
  reapStaleSessions(now);

  const row: pomodoroRepo.SessionInsert = {
    id: ulid(now),
    todoId: input.todoId ?? null,
    phase: input.phase,
    plannedSeconds: input.plannedSeconds,
    actualSeconds: 0,
    startedAt: input.startedAt,
    endedAt: null,
    completed: false,
    interrupted: false,
    taskLabel,
    createdAt: now,
  };

  pomodoroRepo.insert(row);

  const created = pomodoroRepo.findById(row.id);
  if (!created) throw new AppError(ERROR_CODES.DATABASE_ERROR, '创建番茄会话失败');
  return toDto(created);
}

/**
 * 更新会话（阶段结束时）。
 *
 * **两条服务端会覆盖客户端的规则**（都是为了让历史数据保持可信）：
 *
 * 1. **完成的会话，实际时长一律等于计划时长。** 客户端若在计时归零后
 *    隔了两小时才上报，它会算出「专注 2 小时」—— 那是错的，用户只是没关页面。
 * 2. **实际时长不会超过计划时长。** 中断的番茄同理，最多算到计划时长为止。
 *
 * 这类「客户端算错了但服务端能纠正」的字段，值得在服务端兜一次。
 *
 * @param id 会话 id
 * @param input 更新入参
 * @returns 更新后的会话
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export function updateSession(id: string, input: UpdateSessionInput): PomodoroSession {
  const existing = pomodoroRepo.findById(id);
  if (!existing) throw errors.notFound('番茄会话');

  const actualSeconds = input.completed
    ? existing.plannedSeconds
    : Math.min(input.actualSeconds, existing.plannedSeconds);

  pomodoroRepo.update(id, {
    endedAt: input.endedAt,
    actualSeconds,
    completed: input.completed,
    // 完成与中断互斥：完成的会话不该同时被打上中断标记，
    // 否则完成率的分母会把它算两次
    interrupted: input.completed ? false : input.interrupted,
  });

  const saved = pomodoroRepo.findById(id);
  if (!saved) throw errors.notFound('番茄会话');
  return toDto(saved);
}

/**
 * 取统计数据。
 *
 * @param range 区间
 * @returns 统计结果
 */
export function getStats(range: StatsRange): PomodoroStats {
  const now = Date.now();
  const { from, to } = rangeBounds(range, now);

  const rangeRows = pomodoroRepo.listAllInRange(from, to);
  const summary = summarizePomodoro(toRecords(rangeRows), now);

  // 连续天数要看比统计区间更长的历史：只按今天算，
  // 一个坚持了 30 天的人会看到「连续 0 天」
  const streakFrom = startOfLocalDay(now) - STREAK_WINDOW_DAYS * DAY_MS;
  const streakSummary = summarizePomodoro(
    toRecords(pomodoroRepo.listAllInRange(streakFrom, now + DAY_MS)),
    now,
  );

  return {
    range,
    doneCount: summary.doneCount,
    focusSeconds: summary.focusSeconds,
    completionRate: summary.completionRate,
    streakDays: streakSummary.streakDays,
    byDay: summary.byDay,
    // 记录按开始时间倒序，与列表接口保持一致
    records: [...rangeRows].sort((a, b) => b.startedAt - a.startedAt).map(toDto),
  };
}

/**
 * 按任务聚合专注秒数（仪表盘的「时间分布」用）。
 *
 * @param from 起始时间
 * @returns 任务 id 与秒数；`todoId` 为 null 表示自由专注
 */
export function focusSecondsByTodo(
  from: number,
): Array<{ todoId: string | null; seconds: number }> {
  return pomodoroRepo.focusSecondsByTodo(from);
}

/**
 * 统计「本周专注时长」与上一周的对比（仪表盘卡片用）。
 *
 * 两周都按**本地日**切分，且都是 7 天滑动窗口。
 *
 * @param now 当前时间
 * @returns 本周秒数、上周秒数与变化百分比
 */
export function weeklyFocus(now: number = Date.now()): {
  seconds: number;
  previousSeconds: number;
  deltaPercent: number;
  days: Array<{ dateKey: string; focusSeconds: number }>;
} {
  const todayStart = startOfLocalDay(now);
  const thisWeekFrom = todayStart - 6 * DAY_MS;

  const thisWeek = summarizePomodoro(
    toRecords(pomodoroRepo.listAllInRange(thisWeekFrom, now + DAY_MS)),
    now,
  );
  const lastWeek = summarizePomodoro(
    toRecords(pomodoroRepo.listAllInRange(thisWeekFrom - 7 * DAY_MS, thisWeekFrom)),
    now,
  );

  /**
   * 补齐 7 天：某天没有记录时数据库不会返回该行，
   * 前端拿到的数组会缺元素，柱状图就会「少一根」而不是「一根空的」。
   * 补零放在服务端，前端不必再实现一遍日期对齐。
   */
  const dayMap = new Map(thisWeek.byDay.map((day) => [day.dateKey, day.focusSeconds]));
  const days: Array<{ dateKey: string; focusSeconds: number }> = [];

  for (let index = 6; index >= 0; index -= 1) {
    const timestamp = todayStart - index * DAY_MS;
    const dateKey = new Date(timestamp);
    const key = `${dateKey.getFullYear()}-${`${dateKey.getMonth() + 1}`.padStart(2, '0')}-${`${dateKey.getDate()}`.padStart(2, '0')}`;
    days.push({ dateKey: key, focusSeconds: dayMap.get(key) ?? 0 });
  }

  const seconds = thisWeek.focusSeconds;
  const previousSeconds = lastWeek.focusSeconds;

  return {
    seconds,
    previousSeconds,
    // 上周为 0 时不报「增长 100%」这种无意义的数字，直接给 0
    deltaPercent:
      previousSeconds === 0 ? 0 : Math.round(((seconds - previousSeconds) / previousSeconds) * 100),
    days,
  };
}
