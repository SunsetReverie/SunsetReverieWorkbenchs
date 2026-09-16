import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunningSession, Settings } from '@workbench/shared';

/**
 * 番茄钟 store 的状态机测试。
 *
 * 重点覆盖**刷新后的恢复**：这是整个模块里唯一会让统计数据出错的环节。
 * 三个分支的后果差别很大 ——
 * - 还在区间内：无缝接上，不丢任何时间；
 * - 刚过期：按完成结算（钟确实走完了）；
 * - 过期太久：按中断结算（无法确认用户是否在专注），并给出说明。
 *
 * 判错任何一个都会静默污染统计：要么少记、要么凭空多出一段专注时长。
 *
 * ## 两个写这些测试必须知道的实现细节
 *
 * 1. **`remaining` 由 tick 驱动**，不是每次读属性都重算。
 *    因此断言前必须真的推进定时器（`tick()`），否则读到的是上一次 tick 的值。
 *    这不是缺陷 —— 每秒重算 60 次对界面毫无意义。
 * 2. **`running` 的变化经 `watch` 生效**，需要一个微任务周期，
 *    所以要 `await nextTick()` 才会开始走表。
 */

vi.mock('../api/client', () => ({
  api: {
    get: vi.fn(async () => ({ list: [], total: 0, page: 1, pageSize: 20, hits: [] })),
    post: vi.fn(async () => ({ id: 'srv-1' })),
    patch: vi.fn(async () => ({})),
  },
}));

const { api } = await import('../api/client');
const { usePomodoroStore } = await import('./pomodoro');
const { useSettingsStore } = await import('./settings');

/** 基准时刻：2026-09-16 10:00 本地（UTC+8） */
const BASE = new Date(2026, 8, 16, 10, 0, 0).getTime();
const MINUTE = 60 * 1000;

/**
 * 推进时钟并让 tick 真正跑起来。
 *
 * @param ms 推进的毫秒数
 */
async function tick(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await nextTick();
}

/** 取所有「结算会话」的 patch 调用 */
function sessionPatches(): Array<[string, Record<string, unknown>]> {
  return vi
    .mocked(api.patch)
    .mock.calls.filter((call) => String(call[0]).startsWith('/pomodoro/sessions/')) as Array<
    [string, Record<string, unknown>]
  >;
}

/** 取所有「写设置」的 patch 调用 */
function settingsPatches(): Array<[string, Record<string, unknown>]> {
  return vi.mocked(api.patch).mock.calls.filter((call) => call[0] === '/settings') as Array<
    [string, Record<string, unknown>]
  >;
}

/**
 * 构造完整的设置对象。
 *
 * @param runningSession 正在进行的计时状态
 * @returns 设置
 */
function makeSettings(runningSession: unknown): Settings {
  return {
    'pomodoro.focusMinutes': 25,
    'pomodoro.shortBreakMinutes': 5,
    'pomodoro.longBreakMinutes': 15,
    'pomodoro.roundsPerCycle': 4,
    'pomodoro.autoNext': false,
    'notify.pomodoroEnd': false,
    'pomodoro.runningSession': runningSession,
  } as Settings;
}

/**
 * 构造一个「已开始 N 分钟」的持久化计时状态。
 *
 * 显式标注返回类型而不是靠推导：推导会把 `pausedAt: null` 收窄成 `null`，
 * 后面想把它改成时间戳时会报类型错（而那是这个测试的关键场景之一）。
 *
 * @param startedMinutesAgo 多少分钟前开始
 * @param plannedSeconds 计划时长（秒）
 * @returns 计时状态
 */
function running(startedMinutesAgo: number, plannedSeconds = 1500): RunningSession {
  return {
    sessionId: 'srv-existing',
    phase: 'focus',
    plannedSeconds,
    startedAt: BASE - startedMinutesAgo * MINUTE,
    pausedTotalMs: 0,
    pausedAt: null,
    todoId: null,
    taskLabel: '测试任务',
    focusInCycle: 2,
    cycleIndex: 1,
  };
}

/**
 * 准备一个已加载设置的 store 环境。
 *
 * @param runningSession 持久化的计时状态
 */
function setup(runningSession: unknown): void {
  setActivePinia(createPinia());
  const settings = useSettingsStore();
  // 直接写 data：测试关心的是「拿到设置之后会怎么走」，不需要走一遍网络
  settings.data = makeSettings(runningSession);
  settings.loaded = true;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE);
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('恢复计时状态', () => {
  it('还在计划时长内 → 无缝接上，剩余时间按墙钟算', async () => {
    setup(running(10)); // 10 分钟前开始，计划 25 分钟
    const pomo = usePomodoroStore();

    await pomo.restore();

    expect(pomo.running).toBe(true);
    expect(pomo.remaining).toBe(15 * 60); // 还剩 15 分钟
    expect(pomo.progress.focusInCycle).toBe(2);
    expect(pomo.taskLabel).toBe('测试任务');
    // 没有发生任何结算
    expect(sessionPatches()).toHaveLength(0);
  });

  it('★ 刚刚过期（2 小时内）→ 按完成结算', async () => {
    setup(running(26)); // 计划 25 分钟，已过去 26 分钟
    const pomo = usePomodoroStore();

    await pomo.restore();

    const patches = sessionPatches();
    expect(patches).toHaveLength(1);
    const [url, payload] = patches[0]!;
    expect(url).toBe('/pomodoro/sessions/srv-existing');
    expect(payload.completed).toBe(true);
    expect(payload.interrupted).toBe(false);
    // 实际时长是计划时长，而不是「已经过去了 26 分钟」——
    // 后者会把「计时归零后没关页面」算成超长专注
    expect(payload.actualSeconds).toBe(1500);
    expect(pomo.running).toBe(false);
    expect(pomo.restoreNotice).toBeNull();
  });

  it('★ 过期太久（超过 2 小时）→ 按中断结算，并给出说明', async () => {
    setup(running(20 * 60)); // 20 小时前开始
    const pomo = usePomodoroStore();

    await pomo.restore();

    const [, payload] = sessionPatches()[0]!;
    expect(payload.completed).toBe(false);
    expect(payload.interrupted).toBe(true);
    expect(pomo.running).toBe(false);
    // 用户回来发现计时器没了，必须知道那一段被怎么记了
    expect(pomo.restoreNotice).toContain('中断');
  });

  it('没有持久化状态时不恢复', async () => {
    setup(null);
    const pomo = usePomodoroStore();

    await pomo.restore();

    expect(pomo.running).toBe(false);
    expect(sessionPatches()).toHaveLength(0);
  });

  it('★ 恢复时被暂停的会话保持暂停，且不把暂停算成走过的时间', async () => {
    const saved = running(10);
    // 时间轴：10 分钟前开始 → 5 分钟前暂停，此前已累计暂停 2 分钟。
    // 有效专注 = (10 - 5) - 2 = 3 分钟，剩余 22 分钟
    saved.pausedAt = BASE - 5 * MINUTE;
    saved.pausedTotalMs = 2 * MINUTE;
    setup(saved);

    const pomo = usePomodoroStore();
    await pomo.restore();

    expect(pomo.running).toBe(true);
    expect(pomo.paused).toBe(true);
    expect(pomo.remaining).toBe(22 * 60);
    expect(sessionPatches()).toHaveLength(0);
  });
});

describe('开始 / 暂停 / 结束', () => {
  it('开始阶段会用设置里的时长创建服务端会话', async () => {
    setup(null);
    const pomo = usePomodoroStore();

    await pomo.startPhase();
    await nextTick();

    expect(api.post).toHaveBeenCalledTimes(1);
    const [url, payload] = vi.mocked(api.post).mock.calls[0] as [string, Record<string, unknown>];
    expect(url).toBe('/pomodoro/sessions');
    expect(payload.phase).toBe('focus');
    expect(payload.plannedSeconds).toBe(25 * 60);
    expect(pomo.running).toBe(true);
    expect(pomo.remaining).toBe(1500);
  });

  it('★ 暂停期间剩余时间冻结，继续后不被暂停时长污染', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();

    // 走 5 分钟
    await tick(5 * MINUTE);
    expect(pomo.remaining).toBe(20 * 60);

    pomo.pause();
    // 暂停 10 分钟：剩余必须纹丝不动
    await tick(10 * MINUTE);
    expect(pomo.remaining).toBe(20 * 60);
    expect(pomo.paused).toBe(true);

    pomo.resume();
    // 继续后走 1 分钟
    await tick(1 * MINUTE);
    expect(pomo.remaining).toBe(19 * 60);
    expect(pomo.paused).toBe(false);
  });

  it('★ 重置：按已过去的秒数记为中断，而不是计划时长', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();

    // 走了 4 分钟就放弃
    await tick(4 * MINUTE);
    await pomo.resetPhase();

    const [, payload] = sessionPatches()[0]!;
    expect(payload.completed).toBe(false);
    expect(payload.interrupted).toBe(true);
    // 记录的是真实的 4 分钟。写成计划时长虽然不影响「中断不计入总量」，
    // 但记录本身就是错的，而且会让「今天专注了多久」的明细对不上
    expect(payload.actualSeconds).toBe(240);
    expect(pomo.running).toBe(false);
  });

  it('跳过会推进到休息阶段', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();
    expect(pomo.progress.phase).toBe('focus');

    await pomo.skip();

    // autoNext 关着（见 makeSettings），因此停在休息阶段等待手动开始
    expect(pomo.progress.phase).toBe('short_break');
    expect(pomo.running).toBe(false);
  });

  it('★ 计时归零后自动按完成结算，时长用计划值', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();

    // 一路走到计划时长之后
    await tick(25 * MINUTE + 5 * 1000);

    const [, payload] = sessionPatches()[0]!;
    expect(payload.completed).toBe(true);
    expect(payload.actualSeconds).toBe(1500);
    // autoNext 关闭 → 不自动开始下一个阶段
    expect(pomo.running).toBe(false);
    expect(pomo.progress.phase).toBe('short_break');
  });
});

describe('持久化', () => {
  it('★ 存的是起点与暂停时长，而不是「剩余多少秒」', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();

    const saved = settingsPatches()[0]?.[1] as Record<string, unknown>;
    const session = saved['pomodoro.runningSession'] as Record<string, unknown>;

    expect(session.startedAt).toBe(BASE);
    expect(session.plannedSeconds).toBe(1500);
    expect(session.pausedTotalMs).toBe(0);
    // 「剩余秒数」是派生值，落盘即过期，不该出现在持久化结构里
    expect(session.remaining).toBeUndefined();
  });

  it('结束时会话被清空为 null，避免刷新后又「复活」', async () => {
    setup(null);
    const pomo = usePomodoroStore();
    await pomo.startPhase();
    await nextTick();
    vi.clearAllMocks();

    await pomo.resetPhase();

    const cleared = settingsPatches().some((call) => call[1]['pomodoro.runningSession'] === null);
    expect(cleared).toBe(true);
  });
});
