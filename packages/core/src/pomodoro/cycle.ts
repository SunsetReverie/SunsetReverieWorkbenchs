/**
 * 番茄轮次流转（阶段状态机）。
 *
 * 规则很简单但**必须只有一份实现**：焦点 → 短休息 → 焦点 …，
 * 每完成 `roundsPerCycle` 个专注后进入一次长休息，长休息结束才开始新一轮。
 * 前后端各写一遍的话，「第 3 个番茄之后该休息多久」这种问题
 * 会在界面上显示成一个样、入库成另一个样，而且不会有任何报错。
 */

/** 番茄阶段 */
export type PomodoroPhase = 'focus' | 'short_break' | 'long_break';

/** 轮次配置（对应设置项 `pomodoro.*`） */
export interface PomodoroConfig {
  /** 专注时长（分钟） */
  focusMinutes: number;
  /** 短休息（分钟） */
  shortBreakMinutes: number;
  /** 长休息（分钟） */
  longBreakMinutes: number;
  /** 每多少轮专注后进入长休息 */
  roundsPerCycle: number;
}

/** 当前所处的阶段与轮次 */
export interface PomodoroProgress {
  /** 当前阶段 */
  phase: PomodoroPhase;
  /** 本轮（cycle）内**已完成**的专注个数，取值 0..roundsPerCycle */
  focusInCycle: number;
  /** 第几轮，从 1 开始 */
  cycleIndex: number;
}

/** 阶段 + 轮次 + 计划时长 */
export interface PomodoroStep extends PomodoroProgress {
  /** 该阶段的计划时长（秒） */
  plannedSeconds: number;
}

/**
 * 取某阶段的计划时长。
 *
 * @param phase 阶段
 * @param config 轮次配置
 * @returns 秒数
 */
export function plannedSecondsOf(phase: PomodoroPhase, config: PomodoroConfig): number {
  const minutes =
    phase === 'focus'
      ? config.focusMinutes
      : phase === 'long_break'
        ? config.longBreakMinutes
        : config.shortBreakMinutes;
  return Math.max(1, Math.round(minutes * 60));
}

/**
 * 取初始进度（打开页面、开始第一轮时的状态）。
 *
 * @param config 轮次配置
 * @returns 第 1 轮的专注阶段
 */
export function initialProgress(config: PomodoroConfig): PomodoroStep {
  const progress: PomodoroProgress = { phase: 'focus', focusInCycle: 0, cycleIndex: 1 };
  return { ...progress, plannedSeconds: plannedSecondsOf(progress.phase, config) };
}

/**
 * 推进到下一个阶段。
 *
 * 三种转移：
 * - 专注结束 → 本轮已满则长休息，否则短休息；
 * - 短休息结束 → 继续本轮的专注；
 * - 长休息结束 → 进入下一轮，专注计数归零。
 *
 * @param current 当前进度
 * @param config 轮次配置
 * @returns 下一阶段的进度
 *
 * @example
 * // roundsPerCycle = 4，第 4 个专注结束后进入长休息
 * advanceProgress({ phase: 'focus', focusInCycle: 3, cycleIndex: 1 }, config);
 * // => { phase: 'long_break', focusInCycle: 4, cycleIndex: 1, plannedSeconds: 900 }
 */
export function advanceProgress(current: PomodoroProgress, config: PomodoroConfig): PomodoroStep {
  let next: PomodoroProgress;

  if (current.phase === 'focus') {
    const done = current.focusInCycle + 1;
    next = {
      // `>=` 而不是 `==`：设置里把 roundsPerCycle 调小之后，
      // 已经积累的计数可能已经大于新值，用 `==` 会永远跨不进长休息
      phase: done >= config.roundsPerCycle ? 'long_break' : 'short_break',
      focusInCycle: done,
      cycleIndex: current.cycleIndex,
    };
  } else if (current.phase === 'short_break') {
    next = {
      phase: 'focus',
      focusInCycle: current.focusInCycle,
      cycleIndex: current.cycleIndex,
    };
  } else {
    next = { phase: 'focus', focusInCycle: 0, cycleIndex: current.cycleIndex + 1 };
  }

  return { ...next, plannedSeconds: plannedSecondsOf(next.phase, config) };
}

/**
 * 取进度指示点的状态（设计稿里那排小圆点）。
 *
 * @param progress 当前进度
 * @param config 轮次配置
 * @returns 圆点总数与已点亮数量
 */
export function cycleDots(
  progress: PomodoroProgress,
  config: PomodoroConfig,
): { total: number; filled: number } {
  return {
    total: config.roundsPerCycle,
    // 专注阶段时当前这个还没完成，点亮的是**已完成的**个数；
    // 这样「第 1 个番茄进行中」时一个点都不亮，语义一致
    filled: Math.min(progress.focusInCycle, config.roundsPerCycle),
  };
}
