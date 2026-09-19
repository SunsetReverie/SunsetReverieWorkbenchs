import { z } from 'zod';

/**
 * 数据看板契约。
 *
 * ## 为什么把「格式化好的文本」也放进契构
 *
 * 卡片上的 `23.5h`、`5 天`、`▲ 12%` 不是前端拼的，而是 core 算好后
 * 直接给的（`value` / `deltaText`）。理由是**口径只能有一处**：
 * 前端自己把秒数转成小时、自己决定保留几位小数，桌面端接入时就会
 * 出现「同一个数据在网页版是 23.5h、在桌面版是 23.46h」这种问题。
 *
 * 与 AI 工具卡片上的 `summary` 是同一条原则：**展示与实际同源**。
 */

/**
 * 看板的时间区间。
 *
 * ⚠️ 刻意**不复用**番茄钟那边的 `StatsRange`：两者的取值不同
 * （那边是 `today|week|month`，这里需要 `week|month|year`），
 * 共用一个名字会导致「改了这边那边报错」，或者更糟 ——
 * 有人把两边合并成一个「更通用」的枚举，于是各自多出一个没意义的取值。
 */
export const STATS_OVERVIEW_RANGES = ['week', 'month', 'year'] as const;
export type StatsOverviewRange = (typeof STATS_OVERVIEW_RANGES)[number];

/** 概览卡片的查询参数 */
export const StatsRangeQuery = z.object({
  range: z.enum(STATS_OVERVIEW_RANGES).default('week'),
});
export type StatsRangeQuery = z.infer<typeof StatsRangeQuery>;

/** 概览卡片 */
export const StatsCard = z.object({
  /** 指标标识（focus | todos | notes | streak） */
  key: z.string(),
  label: z.string(),
  /** 主数值的**展示文本**（如 `23.5h`、`86`、`5 天`） */
  value: z.string(),
  /**
   * 与上一周期的对比文案（如 `▲ 12%`、`▲ 2 天`）。
   *
   * 为 null 表示**没有可对比的基线**（上一周期为 0）——
   * 此时不显示比不显示更诚实：从 0 增长到 5 的百分比是无穷大，
   * 显式写出 `+∞%` 或编一个 `+500%` 都是在误导。
   */
  deltaText: z.string().nullable(),
  /** 变化方向，供界面配色；null 时用中性色 */
  direction: z.enum(['up', 'down', 'flat']).nullable(),
});
export type StatsCard = z.infer<typeof StatsCard>;

/** `GET /stats/overview` */
export const StatsOverview = z.object({
  range: z.enum(STATS_OVERVIEW_RANGES),
  /** 区间的人类可读描述（如 `2026-09-10 ~ 2026-09-16`） */
  rangeLabel: z.string(),
  cards: z.array(StatsCard),
});
export type StatsOverview = z.infer<typeof StatsOverview>;

/** 每日专注的查询参数 */
export const StatsDaysQuery = z.object({
  // 上限 366：近一年档要拉满一整年的按天数据，前端再按月聚合成桶
  days: z.coerce.number().int().min(1).max(366).default(7),
});
export type StatsDaysQuery = z.infer<typeof StatsDaysQuery>;

/** `GET /stats/focus-daily` */
export const StatsFocusDaily = z.object({
  totalSeconds: z.number().int().nonnegative(),
  days: z.array(
    z.object({
      /** 本地日期键，形如 `2026-09-16` */
      dateKey: z.string(),
      /** 轴上的短标签（如 `09-16`） */
      label: z.string(),
      seconds: z.number().int().nonnegative(),
      /** 小时数，保留一位小数（图表上直接标注用） */
      hours: z.number().nonnegative(),
    }),
  ),
});
export type StatsFocusDaily = z.infer<typeof StatsFocusDaily>;

/** `GET /stats/todo-completion` */
export const StatsTodoCompletion = z.object({
  /** 区间内创建的任务数（分母） */
  total: z.number().int().nonnegative(),
  /** 其中已完成的 */
  done: z.number().int().nonnegative(),
  /** 完成率（0~100 的整数） */
  percent: z.number().int().min(0).max(100),
  /** 完成时未超过到期时间（含无到期时间的） */
  onTime: z.number().int().nonnegative(),
  /** **当前**仍未完成且已过期（不受区间限制） */
  overdue: z.number().int().nonnegative(),
  /** **当前**正在进行的任务数（不受区间限制） */
  doing: z.number().int().nonnegative(),
});
export type StatsTodoCompletion = z.infer<typeof StatsTodoCompletion>;

/** `GET /stats/time-distribution` 的一片 */
export const StatsSlice = z.object({
  key: z.string(),
  label: z.string(),
  /** 标签色；null 时前端按名称取稳定色 */
  color: z.string().nullable(),
  seconds: z.number().int().nonnegative(),
  /** 占比（0~100 的整数） */
  percent: z.number().int().min(0).max(100),
});
export type StatsSlice = z.infer<typeof StatsSlice>;

/** `GET /stats/time-distribution` */
export const StatsTimeDistribution = z.object({
  totalSeconds: z.number().int().nonnegative(),
  /** 按秒数倒序 */
  slices: z.array(StatsSlice),
});
export type StatsTimeDistribution = z.infer<typeof StatsTimeDistribution>;

/** 热力图的查询参数 */
export const StatsWeeksQuery = z.object({
  weeks: z.coerce.number().int().min(1).max(53).default(14),
});
export type StatsWeeksQuery = z.infer<typeof StatsWeeksQuery>;

/** 热力图的一格 */
export const StatsHeatmapCell = z.object({
  /** 本地日期键 */
  date: z.string(),
  /** 0~4 的等级 */
  level: z.number().int().min(0).max(4),
  seconds: z.number().int().nonnegative(),
  /**
   * 是否属于「还没到的那天」。
   *
   * 必须区分出来：未来的空白格与「那天没专注」在图上都是浅色，
   * 但含义完全不同 —— 把未来渲染成「没专注」会让人以为自己在偷懒。
   */
  future: z.boolean(),
});
export type StatsHeatmapCell = z.infer<typeof StatsHeatmapCell>;

/** `GET /stats/focus-heatmap` */
export const StatsFocusHeatmap = z.object({
  /** 实际的周数 */
  weeks: z.number().int().positive(),
  totalSeconds: z.number().int().nonnegative(),
  /** 单日最高秒数（图例与相对比较用） */
  maxSeconds: z.number().int().nonnegative(),
  /** 按时间正序、按周排列（每 7 个为一列） */
  cells: z.array(StatsHeatmapCell),
});
export type StatsFocusHeatmap = z.infer<typeof StatsFocusHeatmap>;
