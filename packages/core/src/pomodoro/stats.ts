import { toLocalDateKey } from '../time';

/**
 * 番茄统计口径。
 *
 * ⚠️ 这个文件的口径**必须固定**，否则看板数字会漂 ——
 * 同一个「本周专注 23.5 小时」，换个写法人人算出不同结果。
 * 因此口径写在 docs/数据库设计.md §2.7 的表格里，这里逐条落地并测试。
 *
 * 两条最容易被写错的规则：
 * 1. **中断的番茄不计入专注时长**（`completed = 1` 是硬条件）；
 * 2. 所有「按天」的聚合必须走**本地时区**，不能用 UTC 切的日期。
 */

/** 统计所需的会话字段（只取用得到的，避免和完整实体耦合） */
export interface PomodoroRecord {
  /** focus | short_break | long_break */
  phase: string;
  /** 实际专注秒数 */
  actualSeconds: number;
  /** 是否完整走完 */
  completed: boolean;
  /** 是否被手动重置 / 跳过 */
  interrupted: boolean;
  /** 开始时间（Unix 毫秒，UTC） */
  startedAt: number;
}

/** 单日汇总 */
export interface PomodoroDaySummary {
  /** 本地日期键，形如 `2026-09-16` */
  dateKey: string;
  /** 当天专注秒数（仅计完成的专注） */
  focusSeconds: number;
  /** 当天完成的番茄数 */
  doneCount: number;
}

/** 统计结果 */
export interface PomodoroStats {
  /** 完成的番茄数 */
  doneCount: number;
  /** 专注总秒数 */
  focusSeconds: number;
  /** 完成率（0~100 的整数）；没有已完成也没有中断时为 0 */
  completionRate: number;
  /** 连续专注天数 */
  streakDays: number;
  /** 按本地日汇总 */
  byDay: PomodoroDaySummary[];
}

/**
 * 判断一条记录是否算「完成的专注」。
 *
 * 抽成函数是为了让口径只有一个定义点：凡是涉及专注时长与番茄数的地方
 * 都调它，避免某处漏写 `phase === 'focus'` 或漏写 `completed`。
 *
 * @param record 会话记录
 * @returns 是否计入
 */
export function isCompletedFocus(record: PomodoroRecord): boolean {
  return record.phase === 'focus' && record.completed;
}

/**
 * 汇总番茄统计。
 *
 * @param records 会话记录（顺序不限）
 * @param now 当前时间，默认取系统时间；显式传入便于测试时区边界
 * @returns 统计结果
 *
 * @example
 * // 中断的番茄不计入时长
 * summarizePomodoro([
 *   { phase: 'focus', actualSeconds: 900, completed: false, interrupted: true, startedAt: Date.now() },
 * ]).focusSeconds; // => 0
 */
export function summarizePomodoro(
  records: readonly PomodoroRecord[],
  now: number = Date.now(),
): PomodoroStats {
  let doneCount = 0;
  let focusSeconds = 0;
  let interruptedCount = 0;

  /** 本地日期键 → 当天汇总 */
  const days = new Map<string, PomodoroDaySummary>();

  for (const record of records) {
    if (record.phase !== 'focus') continue;

    if (isCompletedFocus(record)) {
      doneCount += 1;
      focusSeconds += record.actualSeconds;

      const dateKey = toLocalDateKey(record.startedAt);
      const bucket = days.get(dateKey) ?? { dateKey, focusSeconds: 0, doneCount: 0 };
      bucket.focusSeconds += record.actualSeconds;
      bucket.doneCount += 1;
      days.set(dateKey, bucket);
    } else if (record.interrupted) {
      // 完成率的分母只收「有结论」的番茄：既不完成也不中断的（异常退出的遗留会话）
      // 不参与计算，否则一次崩溃就会把完成率永久拉低
      interruptedCount += 1;
    }
  }

  const settled = doneCount + interruptedCount;

  return {
    doneCount,
    focusSeconds,
    completionRate: settled === 0 ? 0 : Math.round((doneCount / settled) * 100),
    streakDays: countStreakDays(days, now),
    byDay: [...days.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
  };
}

/**
 * 计算连续专注天数。
 *
 * 规则（对应文档口径）：从今天向前数，遇到第一个没有完成记录的日子就停。
 * **今天还没开始不算断**：若今天暂无记录，则从昨天起数 ——
 * 否则每天凌晨打开应用都会看到「连续 0 天」，那显然不对。
 *
 * @param days 按本地日汇总的结果
 * @param now 当前时间
 * @returns 连续天数
 */
export function countStreakDays(
  days: ReadonlyMap<string, PomodoroDaySummary>,
  now: number,
): number {
  const DAY_MS = 24 * 60 * 60 * 1000;

  // 从今天开始往回找「最近一个有记录的日子」，最多允许今天是空的
  let cursor = now;
  if (!days.has(toLocalDateKey(cursor))) {
    cursor -= DAY_MS;
    if (!days.has(toLocalDateKey(cursor))) return 0;
  }

  let streak = 0;
  // 逐日回退。用 `cursor -= DAY_MS` 而不是操作日期对象：
  // 夏令时切换那天并非严格的 24 小时，但 `toLocalDateKey` 会把它归到正确的本地日，
  // 因此结果仍然正确（连续两天的判断不会因为 1 小时的偏移而错位）
  for (;;) {
    if (!days.has(toLocalDateKey(cursor))) return streak;
    streak += 1;
    cursor -= DAY_MS;

    // 防御：记录异常多时也不会无限循环
    if (streak > 3650) return streak;
  }
}
