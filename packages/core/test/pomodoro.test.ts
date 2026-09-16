import { describe, expect, it } from 'vitest';
import {
  advanceProgress,
  countStreakDays,
  cycleDots,
  elapsedSeconds,
  formatCountdown,
  initialProgress,
  isFinished,
  isPaused,
  pauseTimer,
  plannedSecondsOf,
  progressRatio,
  remainingSeconds,
  resumeTimer,
  summarizePomodoro,
  toLocalDateKey,
  type PomodoroConfig,
  type PomodoroRecord,
} from '../src';

/*
 * 时区在 vitest.config.ts 里统一钉为 Asia/Shanghai（UTC+8），
 * 这里只做**自检**。
 *
 * 为什么需要自检：下面的「本地日 vs UTC 日」测试在 UTC 环境下会全部通过，
 * 却完全测不出时区 bug（因为两者相同）。也就是说，
 * 一旦配置失效，这些测试会**静默地变成空转**。
 * 因此先断言偏移确实是 -480，配置没生效就直接红。
 */
describe('测试环境自检', () => {
  it('★ 时区必须是 UTC+8（否则下面的日界测试等于没测）', () => {
    // getTimezoneOffset 返回的是「UTC - 本地」的分钟数，UTC+8 即 -480
    expect(new Date(2026, 8, 16, 12, 0).getTimezoneOffset()).toBe(-480);
  });
});

/** 标准轮次配置 */
const CONFIG: PomodoroConfig = {
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  roundsPerCycle: 4,
};

/**
 * 构造本地时间戳。
 *
 * @param month 月（1~12）
 * @param day 日
 * @param hour 时
 * @param minute 分
 * @returns Unix 毫秒
 */
function localTime(month: number, day: number, hour: number, minute: number): number {
  return new Date(2026, month - 1, day, hour, minute, 0, 0).getTime();
}

/**
 * 构造一条专注记录。
 *
 * @param overrides 覆盖字段
 * @returns 记录
 */
function focusRecord(overrides: Partial<PomodoroRecord> = {}): PomodoroRecord {
  return {
    phase: 'focus',
    actualSeconds: 1500,
    completed: true,
    interrupted: false,
    startedAt: localTime(9, 16, 10, 0),
    ...overrides,
  };
}

describe('番茄轮次流转', () => {
  it('初始进度是第 1 轮的专注阶段', () => {
    const step = initialProgress(CONFIG);
    expect(step).toEqual({
      phase: 'focus',
      focusInCycle: 0,
      cycleIndex: 1,
      plannedSeconds: 1500,
    });
  });

  it('各阶段的计划时长来自配置', () => {
    expect(plannedSecondsOf('focus', CONFIG)).toBe(1500);
    expect(plannedSecondsOf('short_break', CONFIG)).toBe(300);
    expect(plannedSecondsOf('long_break', CONFIG)).toBe(900);
  });

  it('专注结束进入短休息', () => {
    const next = advanceProgress({ phase: 'focus', focusInCycle: 0, cycleIndex: 1 }, CONFIG);
    expect(next.phase).toBe('short_break');
    expect(next.focusInCycle).toBe(1);
  });

  it('★ 第 N 个专注结束后进入长休息', () => {
    // roundsPerCycle = 4，所以第 4 个专注之后是长休息
    const third = advanceProgress({ phase: 'focus', focusInCycle: 2, cycleIndex: 1 }, CONFIG);
    expect(third.phase).toBe('short_break');

    const fourth = advanceProgress({ phase: 'focus', focusInCycle: 3, cycleIndex: 1 }, CONFIG);
    expect(fourth.phase).toBe('long_break');
    expect(fourth.focusInCycle).toBe(4);
  });

  it('短休息结束继续本轮的专注', () => {
    const next = advanceProgress({ phase: 'short_break', focusInCycle: 2, cycleIndex: 1 }, CONFIG);
    expect(next).toMatchObject({ phase: 'focus', focusInCycle: 2, cycleIndex: 1 });
  });

  it('★ 长休息结束才开始新一轮，专注计数归零', () => {
    const next = advanceProgress({ phase: 'long_break', focusInCycle: 4, cycleIndex: 1 }, CONFIG);
    expect(next).toMatchObject({ phase: 'focus', focusInCycle: 0, cycleIndex: 2 });
  });

  it('★ 完整走一轮：4 专注 + 3 短休息 + 1 长休息 → 第 2 轮', () => {
    let step = initialProgress(CONFIG);
    const path: string[] = [];

    for (let index = 0; index < 8; index += 1) {
      step = advanceProgress(step, CONFIG);
      path.push(step.phase);
    }

    expect(path).toEqual([
      'short_break',
      'focus',
      'short_break',
      'focus',
      'short_break',
      'focus',
      'long_break',
      'focus',
    ]);
    expect(step).toMatchObject({ cycleIndex: 2, focusInCycle: 0 });
  });

  it('★ 中途把 roundsPerCycle 调小也能进入长休息', () => {
    // 已经完成 5 个（旧配置是 8），此时改成 4：必须立刻进长休息。
    // 用 `=== roundsPerCycle` 判断的实现会永远跨不进去
    const step = advanceProgress(
      { phase: 'focus', focusInCycle: 5, cycleIndex: 1 },
      {
        ...CONFIG,
        roundsPerCycle: 4,
      },
    );
    expect(step.phase).toBe('long_break');
  });

  it('进度点：总数是每轮番茄数，点亮的是已完成个数', () => {
    expect(cycleDots({ phase: 'focus', focusInCycle: 2, cycleIndex: 1 }, CONFIG)).toEqual({
      total: 4,
      filled: 2,
    });
    // 计数超出配置时也不会画出多余的点
    expect(cycleDots({ phase: 'focus', focusInCycle: 9, cycleIndex: 1 }, CONFIG).filled).toBe(4);
  });
});

describe('计时：由墙钟算出，不累加', () => {
  const base = {
    phase: 'focus',
    plannedSeconds: 1500,
    startedAt: 1_000_000,
    pausedTotalMs: 0,
    pausedAt: null,
  };

  it('已过去与剩余都按时间戳算', () => {
    expect(elapsedSeconds(base, 1_000_000 + 65_000)).toBe(65);
    expect(remainingSeconds(base, 1_000_000 + 65_000)).toBe(1435);
  });

  it('★ 跳过中间时刻不影响结果（等价于后台标签页被节流）', () => {
    // 模拟「1 秒一跳」被浏览器节流：从 0 直接跳到 300 秒后再问一次
    const jump = 1_000_000 + 300_000;
    expect(remainingSeconds(base, jump)).toBe(1200);
    // 与「逐秒累减 300 次」的结果一致 —— 累加式实现在这里会因节流而落后
    expect(remainingSeconds(base, jump) + elapsedSeconds(base, jump)).toBe(1500);
  });

  it('★ 暂停期间时间冻结', () => {
    const paused = pauseTimer(base, 1_000_000 + 60_000);
    expect(isPaused(paused)).toBe(true);
    // 暂停 10 分钟后时间仍停在 60 秒
    expect(elapsedSeconds(paused, 1_000_000 + 660_000)).toBe(60);
  });

  it('★ 继续后暂停时长被扣除，而不是继续走', () => {
    const paused = pauseTimer(base, 1_000_000 + 60_000);
    const resumed = resumeTimer(paused, 1_000_000 + 660_000); // 暂停了 10 分钟

    expect(isPaused(resumed)).toBe(false);
    expect(resumed.pausedTotalMs).toBe(600_000);
    // 继续后 1 秒 → 总共过去了 61 秒（不是 661 秒）
    expect(elapsedSeconds(resumed, 1_000_000 + 661_000)).toBe(61);
  });

  it('重复暂停 / 重复继续都是空操作，不产生异常状态', () => {
    const paused = pauseTimer(base, 1_000_000 + 1000);
    expect(pauseTimer(paused, 1_000_000 + 2000)).toBe(paused);

    const resumed = resumeTimer(paused, 1_000_000 + 3000);
    expect(resumeTimer(resumed, 1_000_000 + 4000)).toBe(resumed);
  });

  it('系统时钟被往回调时不会出现负数', () => {
    expect(elapsedSeconds(base, 1_000_000 - 5000)).toBe(0);
    expect(remainingSeconds(base, 1_000_000 - 5000)).toBe(1500);
  });

  it('到点判定与进度比例', () => {
    expect(isFinished(base, 1_000_000 + 1_499_000)).toBe(false);
    expect(isFinished(base, 1_000_000 + 1_500_000)).toBe(true);
    expect(isFinished(base, 1_000_000 + 9_999_000)).toBe(true);

    expect(progressRatio(base, 1_000_000)).toBe(0);
    expect(progressRatio(base, 1_000_000 + 750_000)).toBe(0.5);
    // 超时后夹紧到 1，进度条不该继续转
    expect(progressRatio(base, 1_000_000 + 9_999_000)).toBe(1);
  });

  it('倒计时格式化', () => {
    expect(formatCountdown(1500)).toBe('25:00');
    expect(formatCountdown(330)).toBe('05:30');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-10)).toBe('00:00');
    expect(formatCountdown(3900)).toBe('1:05:00');
    expect(formatCountdown(65, true)).toBe('0:01:05');
  });
});

describe('统计口径', () => {
  it('★ 中断的番茄不计入专注时长与番茄数', () => {
    const stats = summarizePomodoro([
      focusRecord({ actualSeconds: 1500, completed: true }),
      focusRecord({ actualSeconds: 900, completed: false, interrupted: true }),
    ]);

    expect(stats.doneCount).toBe(1);
    expect(stats.focusSeconds).toBe(1500);
  });

  it('★ 完成率 = 完成 / (完成 + 中断)', () => {
    const stats = summarizePomodoro([
      focusRecord(),
      focusRecord(),
      focusRecord(),
      focusRecord({ completed: false, interrupted: true }),
    ]);
    expect(stats.completionRate).toBe(75);
  });

  it('★ 既不完成也不中断的遗留会话不参与完成率', () => {
    // 这类记录来自「应用被强杀」：它没有结论，不该把完成率永久拉低
    const stats = summarizePomodoro([
      focusRecord(),
      focusRecord({ actualSeconds: 30, completed: false, interrupted: false }),
    ]);
    expect(stats.doneCount).toBe(1);
    expect(stats.completionRate).toBe(100);
    expect(stats.focusSeconds).toBe(1500);
  });

  it('休息阶段一律不计入任何专注指标', () => {
    const stats = summarizePomodoro([
      focusRecord(),
      {
        phase: 'short_break',
        actualSeconds: 300,
        completed: true,
        interrupted: false,
        startedAt: Date.now(),
      },
      {
        phase: 'long_break',
        actualSeconds: 900,
        completed: true,
        interrupted: false,
        startedAt: Date.now(),
      },
    ]);
    expect(stats.doneCount).toBe(1);
    expect(stats.focusSeconds).toBe(1500);
    expect(stats.completionRate).toBe(100);
  });

  it('没有任何记录时全部为 0，不出现 NaN', () => {
    const stats = summarizePomodoro([]);
    expect(stats).toMatchObject({
      doneCount: 0,
      focusSeconds: 0,
      completionRate: 0,
      streakDays: 0,
    });
  });

  it('只有中断记录时完成率为 0', () => {
    const stats = summarizePomodoro([focusRecord({ completed: false, interrupted: true })]);
    expect(stats.completionRate).toBe(0);
  });
});

describe('连续专注天数', () => {
  const now = localTime(9, 16, 20, 0);

  /**
   * 构造某个「本地日」的记录集合。
   *
   * @param days 相对今天的天数偏移，0 表示今天
   * @returns 记录列表
   */
  function recordsForDays(days: number[]): PomodoroRecord[] {
    return days.map((offset) => focusRecord({ startedAt: localTime(9, 16 - offset, 10, 0) }));
  }

  it('今天有记录 → 1 天', () => {
    const stats = summarizePomodoro(recordsForDays([0]), now);
    expect(stats.streakDays).toBe(1);
  });

  it('今天 + 昨天 + 前天 → 3 天', () => {
    expect(summarizePomodoro(recordsForDays([0, 1, 2]), now).streakDays).toBe(3);
  });

  it('断档即停止计数', () => {
    // 有今天、昨天、大前天（缺前天）
    expect(summarizePomodoro(recordsForDays([0, 1, 3]), now).streakDays).toBe(2);
  });

  it('★ 今天还没开始不算断（从昨天起数）', () => {
    // 否则每天凌晨打开应用都会看到「连续 0 天」
    expect(summarizePomodoro(recordsForDays([1, 2]), now).streakDays).toBe(2);
  });

  it('今天和昨天都没记录 → 0 天', () => {
    expect(summarizePomodoro(recordsForDays([2, 3]), now).streakDays).toBe(0);
  });

  it('中断的记录不构成连续天数', () => {
    const records = [
      focusRecord({ startedAt: localTime(9, 16, 10, 0) }),
      focusRecord({ startedAt: localTime(9, 15, 10, 0), completed: false, interrupted: true }),
    ];
    expect(summarizePomodoro(records, now).streakDays).toBe(1);
  });

  it('同一天多条记录只算一天', () => {
    const records = [
      focusRecord({ startedAt: localTime(9, 16, 9, 0) }),
      focusRecord({ startedAt: localTime(9, 16, 14, 0) }),
      focusRecord({ startedAt: localTime(9, 16, 19, 0) }),
    ];
    const stats = summarizePomodoro(records, now);
    expect(stats.streakDays).toBe(1);
    expect(stats.doneCount).toBe(3);
    expect(stats.byDay).toHaveLength(1);
    expect(stats.byDay[0]?.focusSeconds).toBe(4500);
  });

  it('空集合直接返回 0', () => {
    expect(countStreakDays(new Map(), now)).toBe(0);
  });
});

describe('★ 按本地时区切分日界', () => {
  it('本地 23:59 与次日 00:00 属于不同的一天（UTC 下它们是同一天）', () => {
    // Asia/Shanghai 是 UTC+8：
    //   2026-09-15 23:59 本地 = 2026-09-15 15:59 UTC
    //   2026-09-16 00:00 本地 = 2026-09-15 16:00 UTC
    const beforeMidnight = localTime(9, 15, 23, 59);
    const afterMidnight = localTime(9, 16, 0, 0);

    expect(new Date(beforeMidnight).toISOString().slice(0, 10)).toBe('2026-09-15');
    expect(new Date(afterMidnight).toISOString().slice(0, 10)).toBe('2026-09-15');

    // 两者 UTC 日相同，但本地日必须不同 ——
    // 用 SQL 的 date() 或 UTC 切片做聚合会在这里把两天的记录并成一天
    expect(toLocalDateKey(beforeMidnight)).toBe('2026-09-15');
    expect(toLocalDateKey(afterMidnight)).toBe('2026-09-16');
    expect(toLocalDateKey(beforeMidnight)).not.toBe(toLocalDateKey(afterMidnight));

    const stats = summarizePomodoro([
      focusRecord({ startedAt: beforeMidnight, actualSeconds: 60 }),
      focusRecord({ startedAt: afterMidnight, actualSeconds: 120 }),
    ]);

    expect(stats.byDay).toHaveLength(2);
    expect(stats.byDay[0]).toMatchObject({ dateKey: '2026-09-15', focusSeconds: 60 });
    expect(stats.byDay[1]).toMatchObject({ dateKey: '2026-09-16', focusSeconds: 120 });
  });

  it('同一天上午与深夜归属同一天', () => {
    const stats = summarizePomodoro([
      focusRecord({ startedAt: localTime(9, 16, 0, 30), actualSeconds: 60 }),
      focusRecord({ startedAt: localTime(9, 16, 23, 30), actualSeconds: 60 }),
    ]);
    expect(stats.byDay).toHaveLength(1);
    expect(stats.byDay[0]?.dateKey).toBe('2026-09-16');
    expect(stats.byDay[0]?.focusSeconds).toBe(120);
  });

  it('byDay 按日期升序，便于直接渲染', () => {
    const stats = summarizePomodoro([
      focusRecord({ startedAt: localTime(9, 16, 10, 0) }),
      focusRecord({ startedAt: localTime(9, 14, 10, 0) }),
      focusRecord({ startedAt: localTime(9, 15, 10, 0) }),
    ]);
    expect(stats.byDay.map((day) => day.dateKey)).toEqual([
      '2026-09-14',
      '2026-09-15',
      '2026-09-16',
    ]);
  });
});
