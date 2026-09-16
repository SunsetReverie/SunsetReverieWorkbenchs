/**
 * 概览卡片。
 *
 * ## 三件事必须固定，否则看板数字会漂
 *
 * 1. **格式化的口径**（`23.5h` 还是 `23.46h`、`5 天` 还是 `5天`）——
 *    放在这里而不是前端，网页版与桌面端才会显示同一个数；
 * 2. **变化幅度的语义**：专注/待办/笔记看**百分比**，
 *    而连续专注看**天数差**（`▲ 2 天`）。用百分比表达「连续天数」很怪：
 *    从 3 天到 5 天是 +67%，但人不这么理解自己的习惯；
 * 3. **上期为 0 时的处理**：返回 null 而不是编一个数（见 `percentDelta`）。
 */

/** 变化方向（供界面配色）；null 表示没有可对比的基线 */
export type DeltaDirection = 'up' | 'down' | 'flat';

/** 一个周期的四项指标 */
export interface OverviewMetrics {
  /** 专注秒数（仅计完成的专注，口径见 `pomodoro/stats.ts`） */
  focusSeconds: number;
  /** 完成的待办数 */
  todosDone: number;
  /** 新建的笔记数 */
  notesCreated: number;
  /** 连续专注天数 */
  streakDays: number;
}

/** 概览卡片 */
export interface OverviewCard {
  key: string;
  label: string;
  /** 展示文本 */
  value: string;
  /** 对比文案；null 表示没有基线 */
  deltaText: string | null;
  direction: DeltaDirection | null;
}

/**
 * 把秒数格式化成读得懂的时长。
 *
 * 不足一小时用分钟：`0.3h` 不如 `18m` 直观 ——
 * 而看板上「今天专注了 18 分钟」与「0.3 小时」给人的感受完全不同。
 *
 * @param seconds 秒数
 * @returns 展示文本
 */
export function formatFocusDuration(seconds: number): string {
  if (seconds <= 0) return '0h';
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;

  return `${(seconds / 3600).toFixed(1)}h`;
}

/**
 * 计算百分比变化。
 *
 * ⚠️ 上期为 0 时返回 null，**不返回 0 也不返回 100%**。
 *
 * 从 0 增长到 5 的变化率是无穷大。显示 `+∞%` 很蠢，而
 * 「从 0 变到 1 也算 +100%」这种约定会让一次偶发行为看起来像巨大进步。
 * 此时如实说「没有可对比的基线」比给一个数更诚实 —— 界面会不显示变化角标。
 *
 * @param current 本期
 * @param previous 上期
 * @returns 百分比与方向；无基线时为 null
 */
export function percentDelta(
  current: number,
  previous: number,
): { text: string; direction: DeltaDirection } | null {
  if (previous <= 0) return null;

  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return { text: '—', direction: 'flat' };

  const arrow = percent > 0 ? '▲' : '▼';
  return { text: `${arrow} ${Math.abs(percent)}%`, direction: percent > 0 ? 'up' : 'down' };
}

/**
 * 计算天数差。
 *
 * @param current 本期
 * @param previous 上期
 * @returns 文案与方向；两者都为 0 时返回中性
 */
export function daysDelta(
  current: number,
  previous: number,
): { text: string; direction: DeltaDirection } {
  const diff = current - previous;
  if (diff === 0) return { text: '—', direction: 'flat' };

  return {
    text: `${diff > 0 ? '▲' : '▼'} ${Math.abs(diff)} 天`,
    direction: diff > 0 ? 'up' : 'down',
  };
}

/**
 * 构造四张概览卡片。
 *
 * @param current 本期指标
 * @param previous 上期指标
 * @returns 卡片列表（顺序即展示顺序）
 */
export function buildOverviewCards(
  current: OverviewMetrics,
  previous: OverviewMetrics,
): OverviewCard[] {
  /** 把可能为 null 的变化转成卡片字段 */
  const pack = (
    delta: { text: string; direction: DeltaDirection } | null,
  ): Pick<OverviewCard, 'deltaText' | 'direction'> => ({
    deltaText: delta?.text ?? null,
    direction: delta?.direction ?? null,
  });

  return [
    {
      key: 'focus',
      label: '专注时长',
      value: formatFocusDuration(current.focusSeconds),
      ...pack(percentDelta(current.focusSeconds, previous.focusSeconds)),
    },
    {
      key: 'todos',
      label: '完成待办',
      value: String(current.todosDone),
      ...pack(percentDelta(current.todosDone, previous.todosDone)),
    },
    {
      key: 'notes',
      label: '新增笔记',
      value: String(current.notesCreated),
      ...pack(percentDelta(current.notesCreated, previous.notesCreated)),
    },
    {
      key: 'streak',
      label: '连续专注',
      value: `${current.streakDays} 天`,
      // ★ 连续天数用**天数差**，不用百分比（见文件头）
      ...pack(daysDelta(current.streakDays, previous.streakDays)),
    },
  ];
}
