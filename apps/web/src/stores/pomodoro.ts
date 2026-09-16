import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';
import {
  advanceProgress,
  initialProgress,
  isFinished,
  isPaused,
  pauseTimer,
  plannedSecondsOf,
  progressRatio,
  remainingSeconds,
  resumeTimer,
  type PomodoroConfig,
  type PomodoroPhase,
  type PomodoroProgress,
  type TimerState,
} from '@workbench/core';
import {
  type CreateSessionInput,
  type PomodoroSession,
  type PomodoroStats,
  type RunningSession,
  type StatsRange,
} from '@workbench/shared';
import { api } from '../api/client';
import { useSettingsStore } from './settings';

/**
 * 番茄钟前端状态（含计时器）。
 *
 * ## 计时的两条硬规则
 *
 * 1. **剩余时间永远由墙钟现算**，见 `packages/core` 的 `pomodoro/timer.ts`。
 *    这里只负责每 250ms 把 `now` 推一下，让界面跟着重算 ——
 *    绝不做 `remaining -= 1` 这种累加（后台标签页被节流时必然走偏）。
 * 2. **只在状态切换时落库**（开始 / 暂停 / 继续 / 结束），不是每秒写一次。
 *
 * ## 为什么计时器放在 store 而不是页面组件里
 *
 * 离开番茄钟页面后计时必须继续（顶栏胶囊、切到别的模块都会发生）。
 * 组件卸载会连计时器一起带走，而 store 的生命周期是应用级的。
 */

/** 界面刷新频率（毫秒）。250ms 足够让秒数看起来是「跳」的，又不会造成负担 */
const TICK_MS = 250;

/**
 * 恢复计时状态时，允许「自动按完成结算」的最大过期时长。
 *
 * 关掉浏览器时计时器还在跑，回来时已经过了很久。此时有两种处理：
 * - 恢复了并继续跑 → 显示 00:00 后立刻触发阶段结束，体验突兀；
 * - 直接丢弃 → 用户明明专注了一段，记录却没了。
 *
 * 这里的取舍是：过期在 2 小时以内按**完成**结算（它的钟确实走完了），
 * 超过 2 小时则按**中断**结算 —— 无法确认那段时间用户是否在专注，
 * 而按口径「不确定就不计入时长」正是为此设计的。
 */
const RESUME_GRACE_MS = 2 * 60 * 60 * 1000;

export const usePomodoroStore = defineStore('pomodoro', () => {
  const settings = useSettingsStore();

  /* ==================== 配置 ==================== */

  /** 轮次配置，来自设置项 */
  const config = computed<PomodoroConfig>(() => ({
    focusMinutes: Number(settings.data?.['pomodoro.focusMinutes'] ?? 25),
    shortBreakMinutes: Number(settings.data?.['pomodoro.shortBreakMinutes'] ?? 5),
    longBreakMinutes: Number(settings.data?.['pomodoro.longBreakMinutes'] ?? 15),
    roundsPerCycle: Number(settings.data?.['pomodoro.roundsPerCycle'] ?? 4),
  }));

  /** 阶段结束后是否自动进入下一阶段 */
  const autoNext = computed(() => Boolean(settings.data?.['pomodoro.autoNext'] ?? true));

  /** 阶段结束是否发系统通知 */
  const notifyOnEnd = computed(() => Boolean(settings.data?.['notify.pomodoroEnd'] ?? true));

  /* ==================== 状态 ==================== */

  /** 当前阶段与轮次 */
  const progress = ref<PomodoroProgress>({ phase: 'focus', focusInCycle: 0, cycleIndex: 1 });
  /** 计时器；null 表示空闲（未开始或已结束） */
  const timer = ref<TimerState | null>(null);
  /** 服务端会话 id；用于结束时 PATCH */
  const sessionId = ref<string | null>(null);
  /** 正在专注的任务 */
  const todoId = ref<string | null>(null);
  const taskLabel = ref<string | null>(null);

  /** 由 tick 推进的「当前时刻」，所有剩余量都由它现算 */
  const now = ref(Date.now());

  /** 统计与今日记录 */
  const stats = ref<PomodoroStats | null>(null);
  const statsRange = ref<StatsRange>('today');
  const loadingStats = ref(false);

  /** 上一次阶段结束的原因，用于界面给一句反馈 */
  const lastOutcome = ref<'completed' | 'interrupted' | null>(null);

  /**
   * 恢复计时时的一句说明。
   *
   * 只在「上次的会话过期太久、被按中断结算」时设置 ——
   * 用户回来发现计时器不见了，必须知道那一段被怎么记了，
   * 否则会以为数据丢了（静默丢弃）或者白捡了一段时长（静默算完成）。
   */
  const restoreNotice = ref<string | null>(null);

  /* ==================== 派生 ==================== */

  /** 是否正在计时（含暂停） */
  const running = computed(() => timer.value !== null);
  /** 是否处于暂停 */
  const paused = computed(() => timer.value !== null && isPaused(timer.value));
  /** 当前阶段的计划秒数 */
  const plannedSeconds = computed(
    () => timer.value?.plannedSeconds ?? plannedSecondsOf(progress.value.phase, config.value),
  );
  /** 剩余秒数 */
  const remaining = computed(() =>
    timer.value === null ? plannedSeconds.value : remainingSeconds(timer.value, now.value),
  );
  /** 进度比例（0~1） */
  const ratio = computed(() => (timer.value === null ? 0 : progressRatio(timer.value, now.value)));
  /** 当前是否处于专注阶段 */
  const isFocus = computed(() => progress.value.phase === 'focus');

  /** 是否已到时间（界面据此显示「已完成」态） */
  const finished = computed(() =>
    timer.value === null ? false : isFinished(timer.value, now.value),
  );

  /* ==================== 轮询 ==================== */

  let tickHandle: number | null = null;

  /** 推进 `now`，让所有派生值重算 */
  function startTicking(): void {
    if (tickHandle !== null) return;
    tickHandle = window.setInterval(() => {
      now.value = Date.now();
      // 到点结算放在 tick 里而不是另起一个定时器：
      // 结算是「时间到了」的副作用，用同一个时钟来源才不会出现
      // 「显示 00:00 但迟迟不结束」这种不一致
      if (timer.value !== null && isFinished(timer.value, now.value)) void handlePhaseEnd();
    }, TICK_MS);
  }

  /** 停止轮询 */
  function stopTicking(): void {
    if (tickHandle === null) return;
    window.clearInterval(tickHandle);
    tickHandle = null;
  }

  watch(running, (value) => (value ? startTicking() : stopTicking()));

  /* ==================== 持久化 ==================== */

  /**
   * 把计时状态写入设置，供刷新后恢复。
   *
   * 存的是**起点与暂停时长**，不是「剩余秒数」—— 后者一旦落盘就开始过期。
   */
  function persist(): void {
    const snapshot: RunningSession | null =
      timer.value === null || sessionId.value === null
        ? null
        : {
            sessionId: sessionId.value,
            phase: progress.value.phase,
            plannedSeconds: timer.value.plannedSeconds,
            startedAt: timer.value.startedAt,
            pausedTotalMs: timer.value.pausedTotalMs,
            pausedAt: timer.value.pausedAt,
            todoId: todoId.value,
            taskLabel: taskLabel.value,
            focusInCycle: progress.value.focusInCycle,
            cycleIndex: progress.value.cycleIndex,
          };

    // 失败也不打断：本地计时仍在跑，只是刷新后接不上
    void settings.setKeys({ 'pomodoro.runningSession': snapshot });
  }

  /* ==================== 阶段流转 ==================== */

  /** 结算防重入：tick 每 250ms 触发一次，结算本身是异步的 */
  let settling = false;

  /**
   * 阶段自然结束。
   */
  async function handlePhaseEnd(): Promise<void> {
    if (settling || timer.value === null) return;
    settling = true;

    try {
      const state = timer.value;
      // 完成的会话：实际时长就是计划时长。
      // 传 `Date.now()` 会让「计时归零后没关页面」的情况算出超长的时长
      await settleSession({
        endedAt: state.startedAt + state.plannedSeconds * 1000,
        actualSeconds: state.plannedSeconds,
        completed: true,
        interrupted: false,
      });

      lastOutcome.value = 'completed';
      announce(state.plannedSeconds, true);
      await advanceToNextPhase();
    } finally {
      settling = false;
    }
  }

  /**
   * 进入下一个阶段。
   */
  async function advanceToNextPhase(): Promise<void> {
    const next = advanceProgress(progress.value, config.value);
    progress.value = {
      phase: next.phase,
      focusInCycle: next.focusInCycle,
      cycleIndex: next.cycleIndex,
    };

    timer.value = null;
    sessionId.value = null;

    // 开着自动切换时，专注与休息都自动开始 —— 只让其中一个自动、
    // 另一个要手动点，用户永远记不住哪个是哪个
    if (autoNext.value) await startPhase();
    else persist();
  }

  /**
   * 发一条阶段结束通知。
   *
   * @param planned 刚结束阶段的计划秒数
   * @param completed 是否完整走完
   */
  function announce(planned: number, completed: boolean): void {
    if (!notifyOnEnd.value) return;

    const minutes = Math.round(planned / 60);
    const isFocusPhase = progress.value.phase === 'focus';

    // 记入通知中心（业务记录）：服务端只记账，计时在前端
    void recordNotification(planned, completed, isFocusPhase);

    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const body = completed
      ? isFocusPhase
        ? `休息一下吧（${minutes} 分钟已完成）`
        : '休息结束，继续专注'
      : '本次计时已中断';

    try {
      // 通知只是提醒，构造失败不该影响主流程
      new Notification('番茄钟', { body });
    } catch {
      // 某些环境（权限被撤销、非安全上下文）构造会抛错，忽略即可
    }
  }

  /**
   * 把阶段结束记入通知中心。
   *
   * ## 为什么这件事和桌面弹窗分开写
   *
   * 上面那个 `announce` 会在**浏览器未授权通知**时直接返回，
   * 而「记一笔历史」和「弹一个窗」是两件事：用户拒绝了弹窗权限，
   * 不代表他不想要通知中心里的记录。
   *
   * ## 为什么关掉开关就连记录也不写
   *
   * 设置项叫「番茄钟提醒」。关掉之后如果仍在通知中心里累积未读，
   * 顶栏会出现一个消不掉的红点 —— 而**红点本身就是一种打扰**。
   * 只关弹窗而继续攒红点，会让人觉得这个开关根本没生效。
   *
   * ## 失败必须静默
   *
   * 这是一个「顺手记一笔」的动作。它失败（离线、服务重启中）不该
   * 影响计时器的主流程，更不该弹错误提示打断用户。
   *
   * @param planned 计划秒数
   * @param completed 是否完整走完
   * @param isFocusPhase 刚结束的是否为专注阶段
   */
  async function recordNotification(
    planned: number,
    completed: boolean,
    isFocusPhase: boolean,
  ): Promise<void> {
    const minutes = Math.round(planned / 60);
    const title = !completed
      ? '计时已中断'
      : isFocusPhase
        ? `专注 ${minutes} 分钟完成`
        : '休息结束';

    try {
      await api.post('/notifications', {
        type: 'pomodoro_end',
        title,
        body: completed
          ? isFocusPhase
            ? '休息一下吧'
            : '继续下一个专注'
          : '本次计时未走完，不计入专注时长',
      });

      // 立刻更新顶栏红点，不等下一次轮询（最多要等 30 秒）
      const { useNotificationStore } = await import('./notification');
      await useNotificationStore().loadUnread();
    } catch {
      // 记账失败不影响计时（见上方说明）
    }
  }

  /* ==================== 会话记账 ==================== */

  /**
   * 结束当前会话并写入服务端。
   *
   * @param patch 结束信息
   */
  async function settleSession(patch: {
    endedAt: number;
    actualSeconds: number;
    completed: boolean;
    interrupted: boolean;
  }): Promise<void> {
    const id = sessionId.value;
    if (!id) return;

    try {
      await api.patch<PomodoroSession>(`/pomodoro/sessions/${id}`, patch);
    } catch {
      // 记账失败不回滚本地状态：用户看到的是「这一段结束了」，
      // 而不是一个卡住的计时器。失败会体现在统计数字上，由用户决定是否在意
    }
  }

  /**
   * 开始一个阶段（创建服务端会话并启动计时）。
   *
   * @param phase 阶段；不传表示当前阶段
   */
  async function startPhase(phase?: PomodoroPhase): Promise<boolean> {
    if (running.value) return false;

    if (phase) {
      progress.value = { ...progress.value, phase };
    }

    const currentPhase = progress.value.phase;
    const seconds = plannedSecondsOf(currentPhase, config.value);
    const startedAt = Date.now();

    const payload: CreateSessionInput = {
      phase: currentPhase,
      plannedSeconds: seconds,
      startedAt,
      ...(todoId.value ? { todoId: todoId.value } : {}),
      ...(taskLabel.value ? { taskLabel: taskLabel.value } : {}),
    };

    try {
      const created = await api.post<PomodoroSession>('/pomodoro/sessions', payload);
      sessionId.value = created.id;
    } catch {
      // 定时器是本地的，服务端记账失败不应该让用户无法开始专注 ——
      // 先让它跑起来，结束时若仍失败只是少一条统计
      sessionId.value = null;
    }

    timer.value = {
      phase: currentPhase,
      plannedSeconds: seconds,
      startedAt,
      pausedTotalMs: 0,
      pausedAt: null,
    };
    now.value = Date.now();
    lastOutcome.value = null;
    persist();

    return true;
  }

  /**
   * 暂停。
   */
  function pause(): void {
    if (timer.value === null || isPaused(timer.value)) return;
    timer.value = pauseTimer(timer.value, Date.now());
    persist();
  }

  /**
   * 继续。
   */
  function resume(): void {
    if (timer.value === null || !isPaused(timer.value)) return;
    timer.value = resumeTimer(timer.value, Date.now());
    now.value = Date.now();
    persist();
  }

  /**
   * 放弃当前阶段（重置 / 跳过）。
   *
   * @param options.next 是否直接进入下一阶段（「跳过」用），默认 false（「重置」用）
   */
  async function abandon(options: { next?: boolean } = {}): Promise<void> {
    if (timer.value === null) {
      // 空闲状态下「跳过」也允许：用户可能想直接切到休息
      if (options.next) await advanceToNextPhase();
      return;
    }

    const state = timer.value;
    // 已过去的秒数按墙钟算，不是「计划时长」——中断的番茄要如实记录走了多久
    const elapsed = Math.max(
      0,
      Math.round((now.value - state.startedAt - state.pausedTotalMs) / 1000),
    );

    await settleSession({
      endedAt: Date.now(),
      actualSeconds: Math.min(elapsed, state.plannedSeconds),
      completed: false,
      interrupted: true,
    });

    lastOutcome.value = 'interrupted';
    timer.value = null;
    sessionId.value = null;

    if (options.next) await advanceToNextPhase();
    else {
      // 重置：回到当前阶段的起点，阶段与轮次不变
      persist();
    }

    await fetchStats(statsRange.value);
  }

  /**
   * 重置当前阶段（回到起点，记为中断）。
   */
  async function resetPhase(): Promise<void> {
    await abandon({ next: false });
  }

  /**
   * 跳过当前阶段（记为中断并进入下一阶段）。
   */
  async function skip(): Promise<void> {
    await abandon({ next: true });
  }

  /* ==================== 任务关联 ==================== */

  /**
   * 设置本次专注关联的任务。
   *
   * @param id 任务 id；null 表示自由专注
   * @param label 任务标题快照
   */
  function setTask(id: string | null, label: string | null): void {
    todoId.value = id;
    taskLabel.value = label;
    // 计时中改任务也允许：把「忘了选任务就开始」这个常见疏忽留一条补救路径
    if (running.value) persist();
  }

  /* ==================== 数据加载 ==================== */

  /**
   * 拉取统计。
   *
   * @param range 区间
   */
  async function fetchStats(range: StatsRange = 'today'): Promise<void> {
    statsRange.value = range;
    loadingStats.value = true;
    try {
      stats.value = await api.get<PomodoroStats>('/pomodoro/stats', { range });
    } catch {
      // 统计失败不清空已有数据：让界面显示上一次的结果，
      // 比整块变成空白更能说明「是刷新失败，不是数据没了」
    } finally {
      loadingStats.value = false;
    }
  }

  /**
   * 恢复上次未结束的计时（刷新后调用）。
   *
   * 必须在设置加载**之后**调用，否则读不到 `pomodoro.runningSession`。
   */
  async function restore(): Promise<void> {
    const saved = (settings.data?.['pomodoro.runningSession'] ?? null) as RunningSession | null;
    if (!saved || running.value) return;

    const state: TimerState = {
      phase: saved.phase,
      plannedSeconds: saved.plannedSeconds,
      startedAt: saved.startedAt,
      pausedTotalMs: saved.pausedTotalMs,
      pausedAt: saved.pausedAt,
    };

    progress.value = {
      phase: saved.phase,
      focusInCycle: saved.focusInCycle,
      cycleIndex: saved.cycleIndex,
    };
    todoId.value = saved.todoId;
    taskLabel.value = saved.taskLabel;
    sessionId.value = saved.sessionId;

    const current = Date.now();
    const alreadyOver = isFinished(state, current);
    const overdueMs = current - (state.startedAt + state.plannedSeconds * 1000);

    if (!alreadyOver) {
      // 还在计时区间内 → 无缝接上，一个字节都没丢
      timer.value = state;
      now.value = current;
      return;
    }

    if (overdueMs <= RESUME_GRACE_MS) {
      // 刚过期不久：钟确实走完了，按完成结算
      timer.value = state;
      now.value = current;
      await handlePhaseEnd();
      await fetchStats(statsRange.value);
      return;
    }

    /*
     * 过期太久（关了一整天）：无法确认那段时间用户是否在专注。
     * 按**中断**结算，并在界面上留一句说明 ——
     * 静默丢弃会让用户以为数据丢了，静默算成完成会污染统计。
     */
    await settleSession({
      endedAt: state.startedAt + state.plannedSeconds * 1000,
      actualSeconds: state.plannedSeconds,
      completed: false,
      interrupted: true,
    });

    timer.value = null;
    sessionId.value = null;
    lastOutcome.value = 'interrupted';
    restoreNotice.value = '上次的计时已按「中断」记账：离开太久，无法确认那段时间是否在专注。';
    persist();
    await fetchStats(statsRange.value);
  }

  /**
   * 只重置轮次（不动计时）。
   *
   * 用于「今天从第 1 轮重新开始」这类操作。
   */
  function resetCycle(): void {
    progress.value = { ...initialProgress(config.value) };
    persist();
  }

  /**
   * 退出登录时复位。
   *
   * 命名与其它 store 的 `reset()` 保持一致 —— 布局层是统一遍历调用的，
   * 名字不一样就得为它单独写一行，迟早会漏。
   */
  function reset(): void {
    stopTicking();
    timer.value = null;
    sessionId.value = null;
    todoId.value = null;
    taskLabel.value = null;
    progress.value = { phase: 'focus', focusInCycle: 0, cycleIndex: 1 };
    stats.value = null;
    lastOutcome.value = null;
    restoreNotice.value = null;
  }

  return {
    // 配置
    config,
    autoNext,
    // 状态
    progress,
    timer,
    running,
    paused,
    finished,
    plannedSeconds,
    remaining,
    ratio,
    isFocus,
    todoId,
    taskLabel,
    stats,
    statsRange,
    loadingStats,
    lastOutcome,
    restoreNotice,
    // 操作
    startPhase,
    pause,
    resume,
    resetPhase,
    skip,
    setTask,
    fetchStats,
    restore,
    resetCycle,
    reset,
  };
});
