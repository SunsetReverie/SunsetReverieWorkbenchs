/**
 * 计时计算（纯函数）。
 *
 * ⚠️ 这个文件的核心约定：**剩余时间永远由「墙钟时间戳」算出，绝不累加**。
 *
 * 为什么这一点必须写死在纯函数里而不是散在组件中：
 * 常见写法是 `setInterval(() => remaining -= 1, 1000)`。它有三重问题：
 * 1. `setInterval` 本身不精确，每次偏差都会**累积**，25 分钟下来能差好几秒；
 * 2. 标签页切到后台时浏览器会把定时器节流到 1 次/秒甚至暂停，
 *    切回来时计时器已经落后了几十秒；
 * 3. 页面刷新后无处可恢复 —— 除非把「剩余多少秒」也存起来，
 *    而那个数字本身就已经是错的。
 *
 * 正确做法是只存「什么时候开始的」「暂停了多久」，任何时刻的剩余量都现算。
 * 这样刷新、切后台、系统休眠都不会让计时错乱。
 */

/** 计时器状态（可完整序列化，用于刷新后恢复） */
export interface TimerState {
  /** 阶段 */
  phase: string;
  /** 计划时长（秒） */
  plannedSeconds: number;
  /** 开始时刻（Unix 毫秒） */
  startedAt: number;
  /** 累计已暂停时长（毫秒） */
  pausedTotalMs: number;
  /** 当前正处于暂停时，暂停开始的时刻；未暂停为 null */
  pausedAt: number | null;
}

/**
 * 取已过去的专注秒数（不含暂停时间）。
 *
 * @param state 计时器状态
 * @param now 当前时刻（Unix 毫秒）
 * @returns 已过去的秒数，向下取整，且不会为负
 */
export function elapsedSeconds(state: TimerState, now: number): number {
  // 暂停期间时间冻结在「暂停的那一刻」——这是暂停能生效的唯一原因
  const effectiveNow = state.pausedAt ?? now;
  const elapsedMs = effectiveNow - state.startedAt - state.pausedTotalMs;

  // 系统时钟被往回调时 elapsedMs 会变成负数，按 0 处理而不是显示负数
  return Math.max(0, Math.floor(elapsedMs / 1000));
}

/**
 * 取剩余秒数。
 *
 * @param state 计时器状态
 * @param now 当前时刻
 * @returns 剩余秒数（可能为 0，不会为负）
 */
export function remainingSeconds(state: TimerState, now: number): number {
  return Math.max(0, state.plannedSeconds - elapsedSeconds(state, now));
}

/**
 * 判断是否已到时间。
 *
 * @param state 计时器状态
 * @param now 当前时刻
 * @returns 是否已结束
 */
export function isFinished(state: TimerState, now: number): boolean {
  return remainingSeconds(state, now) <= 0;
}

/**
 * 取进度比例（用于环形进度）。
 *
 * @param state 计时器状态
 * @param now 当前时刻
 * @returns 0~1 的比例
 */
export function progressRatio(state: TimerState, now: number): number {
  if (state.plannedSeconds <= 0) return 1;
  const ratio = elapsedSeconds(state, now) / state.plannedSeconds;
  // 夹紧到 1：超时后进度条不该继续转圈
  return Math.min(1, Math.max(0, ratio));
}

/**
 * 暂停。
 *
 * 重复暂停是空操作（返回原状态），而不是报错 ——
 * 用户连点两次暂停按钮是很常见的事，不该因此产生异常状态。
 *
 * @param state 计时器状态
 * @param now 当前时刻
 * @returns 新状态
 */
export function pauseTimer(state: TimerState, now: number): TimerState {
  if (state.pausedAt !== null) return state;
  return { ...state, pausedAt: now };
}

/**
 * 继续。
 *
 * 把这一段暂停的时长累加进 `pausedTotalMs`，并从 `startedAt` 的角度
 * 看作「时间轴上被挖掉了一段」。
 *
 * @param state 计时器状态
 * @param now 当前时刻
 * @returns 新状态
 */
export function resumeTimer(state: TimerState, now: number): TimerState {
  if (state.pausedAt === null) return state;

  const pausedFor = Math.max(0, now - state.pausedAt);
  return {
    ...state,
    pausedTotalMs: state.pausedTotalMs + pausedFor,
    pausedAt: null,
  };
}

/**
 * 是否处于暂停中。
 *
 * @param state 计时器状态
 * @returns 是否暂停
 */
export function isPaused(state: TimerState): boolean {
  return state.pausedAt !== null;
}
