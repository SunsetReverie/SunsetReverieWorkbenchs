import {
  DAY_MS,
  buildCsv,
  buildCsvFileName,
  buildDailyFocus,
  buildFocusHeatmap,
  buildOverviewCards,
  buildTimeDistribution,
  buildTodoCompletion,
  startOfLocalDay,
  summarizePomodoro,
  toLocalDateKey,
  type OverviewMetrics,
  type PomodoroRecord,
} from '@workbench/core';
import type {
  StatsFocusDaily,
  StatsFocusHeatmap,
  StatsOverview,
  StatsOverviewRange,
  StatsTimeDistribution,
  StatsTodoCompletion,
} from '@workbench/shared';
import * as noteRepo from '../repositories/note.repo';
import * as pomodoroRepo from '../repositories/pomodoro.repo';
import * as tagRepo from '../repositories/tag.repo';
import * as todoRepo from '../repositories/todo.repo';

/**
 * 数据看板：取数 + 组装。
 *
 * 聚合逻辑全部在 `packages/core/src/stats/`（纯函数、有单测），
 * 这里只负责「把行取出来喂给它」—— 与 docs/数据库设计.md §4 的约定一致。
 *
 * ## 区间用**滚动窗口**，不是自然周/月
 *
 * 设计稿的标签是「本周 / 本月 / 本年」，但实现用的是
 * **最近 7 / 30 / 365 天**，界面上也如实写成「近 7 天 / 近 30 天 / 近一年」。
 *
 * 原因是一个具体的可用性问题：自然周在**周一**只有一天数据，
 * 而对比期是完整的上周 —— 于是每周一打开看板，四张卡片全是
 * 深绿色的「▼」大跌幅，而用户其实什么也没做错。
 * 滚动窗口没有这个问题，且与 `/pomodoro/stats`（那边也是「最近 7 天」）口径一致。
 */

/** 连续天数统计的观察窗口：足够覆盖任何合理的 streak */
const STREAK_WINDOW_DAYS = 180;

/**
 * 各区间对应的天数。
 *
 * 写成函数而不是 `Record<...>[range]`：在 `noUncheckedIndexedAccess`
 * 下，索引访问的结果是 `number | undefined`，于是每个用到它的地方
 * 都要补一次收窄 —— 而这是一张**穷尽**的表，多余的分支只会掩盖
 * 将来新增区间时漏配的情况（函数写法会在这里报「不是所有分支都有返回」）。
 *
 * @param range 区间
 * @returns 天数
 */
function daysOf(range: StatsOverviewRange): number {
  if (range === 'week') return 7;
  if (range === 'month') return 30;
  return 365;
}

/**
 * 区间描述文案。
 *
 * ⚠️ 界面上写的是「近 7 天」而不是设计稿的「本周」——
 * 因为实现用的是滚动窗口，叫「本周」会是一句假话（见文件头）。
 *
 * @param range 区间
 * @returns 文案
 */
function labelOf(range: StatsOverviewRange): string {
  if (range === 'week') return '近 7 天';
  if (range === 'month') return '近 30 天';
  return '近一年';
}

/**
 * 计算区间边界。
 *
 * @param range 区间
 * @param now 当前时间
 * @returns 本期与上期的边界（右开区间）
 */
function boundsOf(
  range: StatsOverviewRange,
  now: number,
): { from: number; to: number; previousFrom: number } {
  const days = daysOf(range);
  const todayStart = startOfLocalDay(now);

  const to = todayStart + DAY_MS;
  const from = to - days * DAY_MS;

  return { from, to, previousFrom: from - days * DAY_MS };
}

/**
 * 取一批专注记录（转成 core 需要的形状）。
 *
 * @param from 起始时间
 * @param to 结束时间
 * @returns 记录
 */
function focusRecords(from: number, to: number): PomodoroRecord[] {
  return pomodoroRepo.listAllInRange(from, to).map((row) => ({
    phase: row.phase,
    actualSeconds: row.actualSeconds,
    completed: row.completed,
    interrupted: row.interrupted,
    startedAt: row.startedAt,
  }));
}

/**
 * 汇总一个区间的四项指标。
 *
 * @param from 起始时间
 * @param to 结束时间
 * @param now 当前时间
 * @returns 指标
 */
function metricsOf(from: number, to: number, now: number): OverviewMetrics {
  const summary = summarizePomodoro(focusRecords(from, to), now);

  const todos = todoRepo.listForStats();
  const todosDone = todos.filter(
    (row) => row.completedAt !== null && row.completedAt >= from && row.completedAt < to,
  ).length;

  return {
    focusSeconds: summary.focusSeconds,
    todosDone,
    notesCreated: noteRepo.listCreatedInRange(from, to).length,
    // 连续天数在这里只占位，真值由 streakOf 单独算（它需要更长的窗口）
    streakDays: 0,
  };
}

/**
 * 计算「某个时间点的连续专注天数」。
 *
 * 连续天数**必须看比统计区间更长的历史**：只按区间算的话，
 * 一个坚持了 30 天的人在看「近 7 天」时会看到「连续 0 天」。
 *
 * @param asOf 以哪个时间点为准
 * @returns 连续天数
 */
function streakOf(asOf: number): number {
  const from = startOfLocalDay(asOf) - STREAK_WINDOW_DAYS * DAY_MS;

  // 直接用 summarizePomodoro 的 streakDays：口径已经在 core 里定好了，
  // 这里再调一次 countStreakDays 等于把同一件事用两种形状表达一遍
  return summarizePomodoro(focusRecords(from, asOf), asOf).streakDays;
}

/**
 * 概览卡片。
 *
 * @param range 区间
 * @returns 概览
 */
export function getOverview(range: StatsOverviewRange): StatsOverview {
  const now = Date.now();
  const { from, to, previousFrom } = boundsOf(range, now);

  const current = metricsOf(from, to, now);
  const previous = metricsOf(previousFrom, from, now);

  /*
   * 连续专注的「上期」= **上期结束时**的连续天数，而不是上期区间内的天数。
   * 它是一个「截至某时刻」的量，没有「区间内」的说法 ——
   * 按区间算会得到「上个月一共连续过 12 天」这种谁也解释不清的数。
   */
  current.streakDays = streakOf(now);
  previous.streakDays = streakOf(from);

  return {
    range,
    rangeLabel: `${labelOf(range)}（${toLocalDateKey(from)} ~ ${toLocalDateKey(now)}）`,
    cards: buildOverviewCards(current, previous),
  };
}

/**
 * 每日专注柱状图。
 *
 * @param days 天数
 * @returns 柱子数据
 */
export function getFocusDaily(days: number): StatsFocusDaily {
  const now = Date.now();
  const from = startOfLocalDay(now) - (days - 1) * DAY_MS;

  const summary = summarizePomodoro(focusRecords(from, now + DAY_MS), now);
  const points = buildDailyFocus(summary.byDay, { days, now });

  return {
    totalSeconds: points.reduce((sum, point) => sum + point.seconds, 0),
    days: points,
  };
}

/**
 * 待办完成率。
 *
 * @param range 区间
 * @returns 完成率明细
 */
export function getTodoCompletion(range: StatsOverviewRange): StatsTodoCompletion {
  const now = Date.now();
  const { from, to } = boundsOf(range, now);

  return buildTodoCompletion(todoRepo.listForStats(), { from, to, now });
}

/**
 * 按标签的时间分布。
 *
 * @param range 区间
 * @returns 分布
 */
export function getTimeDistribution(range: StatsOverviewRange): StatsTimeDistribution {
  const now = Date.now();
  const { from } = boundsOf(range, now);

  const focusByTodo = pomodoroRepo.focusSecondsByTodo(from);

  /*
   * 标签按**创建时间**排序后再交给聚合。
   *
   * 聚合规则是「一个任务只归入它的第一个标签」，而仓储返回的
   * 标签顺序是数据库给的、没有 ORDER BY —— 也就是说它**不确定**。
   * 不排序的话，同一个任务在两次请求里可能被算进不同的标签，
   * 表现是「刷新一下分布图就变了」。排序把「第一个」变成确定的。
   */
  const todoIds = focusByTodo.map((item) => item.todoId).filter((id): id is string => id !== null);

  const tagIdsByTodo = todoRepo.findTagIdsByTodoIds(todoIds);
  const tagOrder = new Map(
    [...tagRepo.listAll('todo')]
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((tag, index) => [tag.id, index]),
  );

  const todoTags = [...tagIdsByTodo.entries()].flatMap(([todoId, tagIds]) =>
    [...tagIds]
      .sort(
        (a, b) =>
          (tagOrder.get(a) ?? Number.MAX_SAFE_INTEGER) -
          (tagOrder.get(b) ?? Number.MAX_SAFE_INTEGER),
      )
      .map((tagId) => ({ todoId, tagId })),
  );

  return buildTimeDistribution({
    focusByTodo,
    todoTags,
    tags: tagRepo.listAll('todo').map((tag) => ({ id: tag.id, name: tag.name, color: tag.color })),
  });
}

/**
 * 专注热力图。
 *
 * @param weeks 周数
 * @returns 热力图数据
 */
export function getFocusHeatmap(weeks: number): StatsFocusHeatmap {
  const now = Date.now();
  const from = startOfLocalDay(now) - (weeks + 1) * 7 * DAY_MS;

  // 用 `listCompletedFocusSince`：它只取「已完成的专注」且只带必要字段，
  // 拉 14 周的整行数据是浪费
  const byDay = new Map<string, { focusSeconds: number; doneCount: number }>();

  for (const row of pomodoroRepo.listCompletedFocusSince(from)) {
    const dateKey = toLocalDateKey(row.startedAt);
    const existing = byDay.get(dateKey);

    if (existing) {
      existing.focusSeconds += row.actualSeconds;
      existing.doneCount += 1;
    } else {
      byDay.set(dateKey, { focusSeconds: row.actualSeconds, doneCount: 1 });
    }
  }

  return buildFocusHeatmap(
    [...byDay.entries()].map(([dateKey, value]) => ({ dateKey, ...value })),
    { weeks, now },
  );
}

/**
 * 导出 CSV。
 *
 * 导出的是**逐日明细**：日期、专注时长、番茄数、完成任务数、新增笔记数。
 * 汇总数字在界面上已经有了，导出的价值在于「自己能再算一遍」——
 * 只导四个数的话，用户拿到手仍然没法核对。
 *
 * @param range 区间
 * @returns 文件名与内容
 */
export function exportCsv(range: StatsOverviewRange): { fileName: string; content: string } {
  const now = Date.now();
  const { from, to } = boundsOf(range, now);

  const summary = summarizePomodoro(focusRecords(from, to), now);
  const focusByDay = new Map(summary.byDay.map((day) => [day.dateKey, day]));

  const todosByDay = new Map<string, string[]>();
  for (const row of todoRepo.listForStats()) {
    if (row.completedAt === null || row.completedAt < from || row.completedAt >= to) continue;

    const key = toLocalDateKey(row.completedAt);
    const list = todosByDay.get(key);
    if (list) list.push(row.title);
    else todosByDay.set(key, [row.title]);
  }

  const notesByDay = new Map<string, string[]>();
  for (const note of noteRepo.listCreatedInRange(from, to)) {
    const key = toLocalDateKey(note.createdAt);
    const list = notesByDay.get(key);
    if (list) list.push(note.title);
    else notesByDay.set(key, [note.title]);
  }

  /*
   * 明细列。最后两列是**用户可控的文本**（任务与笔记的标题），
   * 因此它们必须经过 `escapeCsvField` 的公式注入防护 ——
   * 一个叫 `=HYPERLINK(...)` 的待办如果原样写进 CSV，
   * 在 Excel 里打开就会变成一个可点的钓鱼链接。
   */
  const rows: string[][] = [
    [
      '日期',
      '专注秒数',
      '专注小时',
      '完成番茄数',
      '完成任务数',
      '完成任务',
      '新增笔记数',
      '新增笔记',
    ],
  ];

  for (let offset = 0; offset < daysOf(range); offset += 1) {
    const timestamp = from + offset * DAY_MS;
    const key = toLocalDateKey(timestamp);
    const focus = focusByDay.get(key);

    const todos = todosByDay.get(key) ?? [];
    const notes = notesByDay.get(key) ?? [];

    rows.push([
      key,
      String(focus?.focusSeconds ?? 0),
      String(Math.round(((focus?.focusSeconds ?? 0) / 3600) * 100) / 100),
      String(focus?.doneCount ?? 0),
      String(todos.length),
      // 多条用 ` / ` 连接：分隔符选它是因为它不含逗号与引号，
      // 视觉上也不会和标题里的标点混淆
      todos.join(' / '),
      String(notes.length),
      notes.join(' / '),
    ]);
  }

  return {
    fileName: buildCsvFileName(`workbench-stats-${range}`, now),
    content: buildCsv(rows),
  };
}
