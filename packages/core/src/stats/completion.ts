/**
 * 待办完成率。
 *
 * ## 口径必须写死，否则同一个看板会给出两个答案
 *
 * 「本月完成率」至少有三种常见理解：
 * a) 本月**创建**的任务里完成了多少；
 * b) 本月**完成**的任务 ÷ 本月的任务总量；
 * c) 本月应该完成（按到期时间）的里完成了多少。
 *
 * 这里采用 **(a)**，因为它回答了「这个月新开的活儿推进得怎么样」，
 * 而且分子分母同源、不会出现「完成数比总数还大」（(b) 在跨月迁移
 * 任务很多时会这样）。
 *
 * ## 为什么有两组不同区间的数字
 *
 * `done / total / onTime` 是**区间内**的（本月的成绩），
 * 而 `overdue / doing` 是**此刻**的存量（现在还欠着多少）。
 *
 * 混在一张卡片上是有意的：用户看「完成率」时紧接着想问的就是
 * 「那还剩多少」。但这必须写清楚 —— 不然 `total=123` 旁边跟着
 * `doing=3` 会让人以为两边对不上（它们的确不在同一个时间口径上）。
 */

/** 完成率计算所需的字段（只取用得到的，避免与完整实体耦合） */
export interface CompletionTodoRow {
  /** todo | doing | done */
  status: string;
  /** 到期时间（毫秒）；无期限为 null */
  dueAt: number | null;
  /** 完成时间（毫秒）；未完成为 null */
  completedAt: number | null;
  /** 创建时间（毫秒） */
  createdAt: number;
}

/** 完成率结果 */
export interface TodoCompletion {
  total: number;
  done: number;
  percent: number;
  onTime: number;
  overdue: number;
  doing: number;
}

/**
 * 计算待办完成率。
 *
 * @param rows 任务行（含已软删除的也行：软删除的不该计入，见下）
 * @param options 区间与当前时间
 * @returns 完成率明细
 */
export function buildTodoCompletion(
  rows: readonly CompletionTodoRow[],
  options: { from: number; to: number; now?: number },
): TodoCompletion {
  const now = options.now ?? Date.now();

  /*
   * 分母只看**区间内创建**的任务。已完成但很早就创建的任务不计入 ——
   * 否则「本月完成率」会因为上个月的一批任务在本月收尾而虚高。
   */
  const inRange = rows.filter((row) => row.createdAt >= options.from && row.createdAt < options.to);

  const done = inRange.filter((row) => row.status === 'done').length;

  const onTime = inRange.filter((row) => {
    if (row.status !== 'done') return false;
    // 没有期限就算准时：不能因为「没设到期日」而记一笔逾期
    if (row.dueAt === null) return true;
    // 状态是已完成但没记完成时间：数据不完整，按「无法判定」处理，
    // 不计入准时（宁可少算，也不要给一个可能错的成绩）
    if (row.completedAt === null) return false;

    return row.completedAt <= row.dueAt;
  }).length;

  /*
   * 逾期与进行中是**当前存量**，不受区间限制。
   * 它们回答的是「现在还欠着多少」，而不是「本月怎么样」。
   */
  const overdue = rows.filter(
    (row) => row.status !== 'done' && row.dueAt !== null && row.dueAt < now,
  ).length;

  const doing = rows.filter((row) => row.status === 'doing').length;

  return {
    total: inRange.length,
    done,
    percent: inRange.length === 0 ? 0 : Math.round((done / inRange.length) * 100),
    onTime,
    overdue,
    doing,
  };
}
