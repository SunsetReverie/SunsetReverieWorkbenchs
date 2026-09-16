import type { PomodoroDaySummary } from '../pomodoro/stats';
import { DAY_MS, startOfLocalDay, toLocalDateKey } from '../time';

/**
 * 图表数据的纯函数聚合。
 *
 * 全部输入原始行数组、输出可直接渲染的结构 —— 与
 * docs/数据库设计.md §4 的约定一致（「便于单测与桌面端复用」）。
 */

/* ==================== 每日专注柱状图 ==================== */

/** 柱子 */
export interface DailyFocusPoint {
  /** 本地日期键 */
  dateKey: string;
  /** 轴上的短标签 */
  label: string;
  seconds: number;
  /** 小时数（保留一位小数） */
  hours: number;
}

/**
 * 把「按本地日汇总」补齐成连续 N 天的柱子。
 *
 * ## 为什么补零必须在服务端做
 *
 * 数据库只会返回**有记录**的那些天。直接用返回的数组画柱状图，
 * 缺席的日子不会显示成「一根空柱子」，而是**整根消失** ——
 * 一周里只专注了两天，图上就只有两根柱子并排，
 * 看起来像是「连续专注了两天」。
 *
 * 日期对齐属于统计口径，因此它在这里（core），而不是各端自己补。
 *
 * @param byDay 按本地日的汇总（顺序不重要）
 * @param options 选项
 * @returns 从早到晚连续的柱子
 */
export function buildDailyFocus(
  byDay: readonly PomodoroDaySummary[],
  options: { days: number; now?: number },
): DailyFocusPoint[] {
  const now = options.now ?? Date.now();
  const days = Math.max(1, Math.floor(options.days));
  const todayStart = startOfLocalDay(now);

  const lookup = new Map(byDay.map((day) => [day.dateKey, day.focusSeconds]));
  const points: DailyFocusPoint[] = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const timestamp = todayStart - offset * DAY_MS;
    const dateKey = toLocalDateKey(timestamp);
    const seconds = lookup.get(dateKey) ?? 0;

    points.push({
      dateKey,
      // 轴的标签只留「月-日」：完整的年月日在刻度上挤不下，
      // 而看板的时间跨度最多几十天，不存在年份歧义
      label: dateKey.slice(5),
      seconds,
      hours: Math.round((seconds / 3600) * 10) / 10,
    });
  }

  return points;
}

/* ==================== 专注热力图 ==================== */

/** 热力图的一格 */
export interface HeatmapCell {
  date: string;
  /** 0~4 */
  level: number;
  seconds: number;
  /** 是否属于还没到的那天 */
  future: boolean;
}

/** 热力图结果 */
export interface HeatmapResult {
  weeks: number;
  totalSeconds: number;
  maxSeconds: number;
  /** 按**列优先**顺序排列：每 7 个是一周（周一到周日） */
  cells: HeatmapCell[];
}

/**
 * 分级阈值（秒）。
 *
 * ## 为什么用固定阈值而不是分位数
 *
 * 分位数（按本次数据的最大值切分）看起来更「自适应」，但它有两个问题：
 * 1. **同一份数据在不同时间会显示成不同颜色** —— 今天最高的那天是深色，
 *    明天多了一条记录，那天就可能变浅。用户会以为数据变了；
 * 2. **图例无法标注** —— 分位数的含义是「相对排名」，
 *    而热力图旁边写「越亮越专注」时，人默认理解成绝对时长。
 *
 * 固定阈值的代价是「专注很多的人会天天满格」，但那是一个**真实**的表达。
 */
const LEVEL_THRESHOLDS = [1800, 3600, 7200];

/**
 * 按秒数取等级。
 *
 * @param seconds 秒数
 * @returns 0~4
 */
export function focusLevel(seconds: number): number {
  if (seconds <= 0) return 0;

  let level = 1;
  for (const threshold of LEVEL_THRESHOLDS) {
    if (seconds >= threshold) level += 1;
  }

  return level;
}

/**
 * 构造热力图。
 *
 * 网格按**周为列、周一为每列第一格**（与中文环境里日历的习惯一致），
 * 因此返回的单元格是列优先顺序：前 7 个是第一周。
 * 由调用方用 `grid-auto-flow: column` 直接铺出来。
 *
 * @param byDay 按本地日的汇总
 * @param options 选项
 * @returns 热力图数据
 */
export function buildFocusHeatmap(
  byDay: readonly PomodoroDaySummary[],
  options: { weeks: number; now?: number },
): HeatmapResult {
  const now = options.now ?? Date.now();
  const weeks = Math.max(1, Math.floor(options.weeks));
  const todayStart = startOfLocalDay(now);

  // 本周的周一：getDay() 里周日是 0，因此 `(dow + 6) % 7` 才是「距周一几天」
  const dow = new Date(todayStart).getDay();
  const thisWeekStart = todayStart - ((dow + 6) % 7) * DAY_MS;
  const firstWeekStart = thisWeekStart - (weeks - 1) * 7 * DAY_MS;

  const lookup = new Map(byDay.map((day) => [day.dateKey, day.focusSeconds]));
  const cells: HeatmapCell[] = [];

  let totalSeconds = 0;
  let maxSeconds = 0;

  for (let index = 0; index < weeks * 7; index += 1) {
    const timestamp = firstWeekStart + index * DAY_MS;
    const date = toLocalDateKey(timestamp);
    const seconds = lookup.get(date) ?? 0;
    const future = timestamp > todayStart;

    /*
     * 未来的格子不计入总数与最大值：它们不是「0 秒的专注」，
     * 而是「还没发生」。混进统计会让「平均每天专注时长」这类
     * 后续计算全部偏低。
     */
    if (!future) {
      totalSeconds += seconds;
      maxSeconds = Math.max(maxSeconds, seconds);
    }

    cells.push({ date, level: future ? 0 : focusLevel(seconds), seconds, future });
  }

  return { weeks, totalSeconds, maxSeconds, cells };
}

/* ==================== 时间分布 ==================== */

/** 分布的一片 */
export interface DistributionSlice {
  key: string;
  label: string;
  color: string | null;
  seconds: number;
  /** 占比（0~100 的整数） */
  percent: number;
}

/**
 * 按任务标签聚合专注时长。
 *
 * ## 一个任务有多个标签时怎么算
 *
 * 只归入它的**第一个**标签，**不重复计入**每个标签。
 *
 * 重复计入看起来更「全面」，但会让占比之和超过 100% ——
 * 而饼图/分布图上出现 130% 会让人以为数据错了（这次是真的错了）。
 * 第一个标签由调用方按**标签创建顺序**给出，因此结果是确定的，
 * 不会因为一次查询的顺序变化而让图表变形。
 *
 * @param input 输入
 * @returns 按秒数倒序的分布
 */
export function buildTimeDistribution(input: {
  focusByTodo: ReadonlyArray<{ todoId: string | null; seconds: number }>;
  todoTags: ReadonlyArray<{ todoId: string; tagId: string }>;
  tags: ReadonlyArray<{ id: string; name: string; color: string | null }>;
  /** 最多保留几片，其余合并为「其他」 */
  maxSlices?: number;
}): { totalSeconds: number; slices: DistributionSlice[] } {
  const maxSlices = Math.max(2, input.maxSlices ?? 8);

  /** 任务 → 第一个标签（按传入顺序，先到先得） */
  const firstTagOf = new Map<string, string>();
  for (const link of input.todoTags) {
    if (!firstTagOf.has(link.todoId)) firstTagOf.set(link.todoId, link.tagId);
  }

  const tagById = new Map(input.tags.map((tag) => [tag.id, tag]));

  /** 累计秒数 */
  const totals = new Map<string, { label: string; color: string | null; seconds: number }>();
  let totalSeconds = 0;

  for (const item of input.focusByTodo) {
    if (item.seconds <= 0) continue;

    totalSeconds += item.seconds;

    const tagId = item.todoId ? firstTagOf.get(item.todoId) : undefined;
    const tag = tagId ? tagById.get(tagId) : undefined;

    // 自由专注（没有关联任务）与没打标签的任务都归到「未分类」
    const key = tag?.id ?? 'uncategorized';
    const label = tag?.name ?? '未分类';
    const color = tag?.color ?? null;

    const existing = totals.get(key);
    if (existing) existing.seconds += item.seconds;
    else totals.set(key, { label, color, seconds: item.seconds });
  }

  const sorted = [...totals.entries()]
    .map(([key, value]) => ({ key, ...value }))
    // 并列时按名称排序：否则同秒数的两片顺序会随 Map 插入顺序变化，
    // 图表看起来「每次刷新都在跳」
    .sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label));

  /*
   * 片数过多时合并尾部。
   *
   * 五十个标签画成五十片没人看得懂，而图例本身会占满整屏。
   * 合并后**如实叫「其他」**，不假装它们不存在。
   */
  const kept = sorted.length > maxSlices ? sorted.slice(0, maxSlices - 1) : sorted;
  const merged = sorted.length > maxSlices ? sorted.slice(maxSlices - 1) : [];

  const toPercent = (seconds: number): number =>
    totalSeconds === 0 ? 0 : Math.round((seconds / totalSeconds) * 100);

  const slices: DistributionSlice[] = kept.map((item) => ({
    key: item.key,
    label: item.label,
    color: item.color,
    seconds: item.seconds,
    percent: toPercent(item.seconds),
  }));

  if (merged.length > 0) {
    const seconds = merged.reduce((sum, item) => sum + item.seconds, 0);
    slices.push({
      key: 'other',
      label: `其他（${merged.length} 项）`,
      color: null,
      seconds,
      percent: toPercent(seconds),
    });
  }

  return { totalSeconds, slices };
}
