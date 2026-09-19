import { and, count, eq, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { DAY_MS, DUE_SOON_WINDOW_MS, startOfLocalDay } from '@workbench/core';
import type { TodoListQuery } from '@workbench/shared';
import { getDb } from '../db';
import { getDatabase } from '../db/client';
import { todoTags, todos } from '../db/schema';

/**
 * 待办仓储。
 *
 * 只做「存取」这一件事：不判断业务语义（逾期、进度由 `packages/core` 的纯函数负责），
 * 也不抛业务异常（那是 service 层的事）。这样仓储可以被单测直接调用。
 */

/** 待办行 */
export type TodoRow = typeof todos.$inferSelect;

/** 待办写入载荷 */
export type TodoInsert = typeof todos.$inferInsert;

/** 待办计数（供统计接口） */
export interface TodoCounts {
  /** 顶层未删除任务总数 */
  total: number;
  /** 已完成 */
  done: number;
  /** 进行中 */
  doing: number;
  /** 已逾期且未完成（截止日早于今天，按本地日判定） */
  overdue: number;
  /** 今日待办且未完成（今天到期 + 之前逾期，与列表 filter=today 同口径） */
  today: number;
}

/**
 * 按 id 查未删除的待办。
 *
 * @param id 待办 id
 * @returns 待办行；不存在或已软删时为 null
 */
export function findById(id: string): TodoRow | null {
  return (
    getDb()
      .select()
      .from(todos)
      .where(and(eq(todos.id, id), isNull(todos.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 查某个父任务下的子任务。
 *
 * @param parentId 父任务 id
 * @returns 子任务行（按 sortOrder 升序）
 */
export function findByParentId(parentId: string): TodoRow[] {
  return getDb()
    .select()
    .from(todos)
    .where(and(eq(todos.parentId, parentId), isNull(todos.deletedAt)))
    .orderBy(sql`${todos.sortOrder} ASC`, sql`${todos.createdAt} ASC`)
    .all();
}

/**
 * 统计某个父任务下子任务的完成情况。
 *
 * @param parentId 父任务 id
 * @returns 总数与已完成数
 */
export function countSubtasks(parentId: string): { total: number; done: number } {
  const row = getDb()
    .select({
      total: count(),
      done: sql<number>`COALESCE(SUM(CASE WHEN ${todos.status} = 'done' THEN 1 ELSE 0 END), 0)`,
    })
    .from(todos)
    .where(and(eq(todos.parentId, parentId), isNull(todos.deletedAt)))
    .all()[0];

  return { total: Number(row?.total ?? 0), done: Number(row?.done ?? 0) };
}

/**
 * 批量统计多个父任务的子任务完成情况。
 *
 * ## 为什么要有批量版本
 *
 * 列表一页几十条，逐条调 `countSubtasks` 就是几十次查询（N+1）。
 * 而列表**必须**带上这个数字：没有它，界面上无法知道哪一行有子任务，
 * 于是「展开子任务」这个功能根本无从发现 —— 用户不会去点一个
 * 看起来点不开的行。
 *
 * 一次 `GROUP BY` 解决，与标签的批量查询（`findTagIdsByTodoIds`）同一个思路。
 *
 * @param parentIds 父任务 id 列表
 * @returns 父任务 id → 总数与已完成数；没有子任务的 id 不出现在结果里
 */
export function countSubtasksByParentIds(
  parentIds: readonly string[],
): Map<string, { total: number; done: number }> {
  const result = new Map<string, { total: number; done: number }>();
  if (parentIds.length === 0) return result;

  const rows = getDb()
    .select({
      parentId: todos.parentId,
      total: count(),
      done: sql<number>`COALESCE(SUM(CASE WHEN ${todos.status} = 'done' THEN 1 ELSE 0 END), 0)`,
    })
    .from(todos)
    .where(
      and(
        isNull(todos.deletedAt),
        sql`${todos.parentId} IN (${sql.join(
          parentIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .groupBy(todos.parentId)
    .all();

  for (const row of rows) {
    // `parent_id` 在建表时可空，而 GROUP BY 不会返回空值组（IN 已经把空排除了），
    // 这里仍然收窄一次以满足类型
    if (row.parentId === null) continue;

    result.set(row.parentId, { total: Number(row.total), done: Number(row.done) });
  }

  return result;
}

/**
 * 插入待办。
 *
 * @param row 待办行
 */
export function insert(row: TodoInsert): void {
  getDb().insert(todos).values(row).run();
}

/**
 * 更新待办。
 *
 * @param id 待办 id
 * @param patch 待更新字段
 * @param expectedUpdatedAt 乐观锁：仅当库中 updatedAt 与之相等时才更新
 * @returns 是否确实更新了一行（乐观锁失败时返回 false）
 */
export function update(
  id: string,
  patch: Partial<TodoInsert>,
  expectedUpdatedAt?: number,
): boolean {
  const conditions: SQL[] = [eq(todos.id, id), isNull(todos.deletedAt)];
  if (expectedUpdatedAt !== undefined) {
    conditions.push(eq(todos.updatedAt, expectedUpdatedAt));
  }

  const result = getDb()
    .update(todos)
    .set(patch)
    .where(and(...conditions))
    .run();

  return Number(result.changes) > 0;
}

/**
 * 软删除待办，并级联软删其子任务。
 *
 * 为什么不交给数据库的 `ON DELETE CASCADE`：那是**物理删除**的级联，
 * 而我们用的是软删除 —— 外键不会因 `deleted_at` 被写入而触发。
 * 这里必须在事务里手动把子任务的 `deleted_at` 一起写上，
 * 否则删除父任务后子任务会变成「查得到但没有父级」的幽灵数据。
 *
 * @param id 待办 id
 * @param now 当前时间（Unix 毫秒）
 * @returns 被软删的 id 列表（父任务在前）
 */
export function softDelete(id: string, now: number): string[] {
  const db = getDatabase();

  db.exec('BEGIN');
  try {
    const subtaskIds = getDb()
      .select({ id: todos.id })
      .from(todos)
      .where(and(eq(todos.parentId, id), isNull(todos.deletedAt)))
      .all()
      .map((row) => row.id);

    for (const targetId of [id, ...subtaskIds]) {
      getDb()
        .update(todos)
        .set({ deletedAt: now, updatedAt: now })
        .where(eq(todos.id, targetId))
        .run();
    }

    db.exec('COMMIT');
    return [id, ...subtaskIds];
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/**
 * 构建列表查询的 WHERE 条件。
 *
 * @param query 已校验的查询参数
 * @param now 当前时间（Unix 毫秒）
 * @returns 条件数组（可直接 and 起来）
 */
function buildConditions(query: TodoListQuery, now: number): SQL[] {
  const conditions: SQL[] = [isNull(todos.deletedAt)];

  // 默认只返回顶层任务：列表里混着子任务会让「进度 = 完成数/总数」被重复计数
  if (!query.includeSubtasks) {
    conditions.push(isNull(todos.parentId));
  }

  const notDone = sql`${todos.status} <> 'done'`;
  const dayStart = startOfLocalDay(now);

  switch (query.filter) {
    case 'today':
      if (query.includeDoneToday) {
        // 仪表盘口径：未完成的今日/逾期任务 + 今天完成的任务。
        // 已完成项不看 dueAt（它可能是 null 或早已过期），
        // 只看 completedAt 是否落在今天 —— 勾完刷新后仍留在面板上。
        // OR 条件必须整体括号：外层 conditions 之间是 AND，
        // 裸拼 OR 会把其余筛选条件（软删、顶层）也「或」进去。
        conditions.push(
          sql`(${todos.dueAt} < ${dayStart + DAY_MS} AND ${todos.status} <> 'done')
            OR (${todos.status} = 'done' AND ${todos.completedAt} IS NOT NULL
              AND ${todos.completedAt} >= ${dayStart} AND ${todos.completedAt} < ${dayStart + DAY_MS})`,
        );
      } else {
        // 「今日待办」= 今天到期 + 之前逾期的未完成任务：
        // 逾期的事今天仍要面对，若只取「今天到期」，
        // 逾期任务会从仪表盘与「今天」页签里凭空消失。
        conditions.push(sql`${todos.dueAt} < ${dayStart + DAY_MS}`, notDone);
      }
      break;
    case 'overdue':
      // 逾期按本地日判定（截止日早于今天），与 core 的 resolveDueState 同一规则 ——
      // 按 dueAt < now 的时刻比较，会让「今天 00:00 截止」的任务白天出现在逾期列表里
      conditions.push(sql`${todos.dueAt} < ${dayStart}`, notDone);
      break;
    case 'important':
      conditions.push(eq(todos.priority, 'high'));
      break;
    case 'doing':
      conditions.push(eq(todos.status, 'doing'));
      break;
    case 'done':
      conditions.push(eq(todos.status, 'done'));
      break;
    default:
      break;
  }

  if (query.priority) {
    conditions.push(eq(todos.priority, query.priority));
  }

  if (query.q) {
    // 用 LIKE 而不是 FTS5：待办量级很小，且需要「子串匹配」这种用户预期
    // （FTS5 对中文分词依赖额外配置，子串匹配反而更符合直觉）
    const keyword = `%${query.q}%`;
    const keywordCondition = or(like(todos.title, keyword), like(todos.description, keyword));
    if (keywordCondition) conditions.push(keywordCondition);
  }

  if (query.dueBefore !== undefined) {
    conditions.push(sql`${todos.dueAt} IS NOT NULL`, sql`${todos.dueAt} <= ${query.dueBefore}`);
  }

  if (query.tagIds) {
    const ids = query.tagIds
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);

    if (ids.length > 0) {
      // 命中任一标签即可（OR 语义），与设计稿的多选筛选一致
      conditions.push(
        sql`${todos.id} IN (
          SELECT todo_id FROM todo_tags
          WHERE tag_id IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`, `,
          )})
        )`,
      );
    }
  }

  return conditions;
}

/**
 * 构建排序子句。
 *
 * @param sort 排序字段
 * @param order 排序方向
 * @returns 排序表达式数组
 */
function buildOrderBy(sort: TodoListQuery['sort'], order: 'asc' | 'desc'): SQL[] {
  const direction = sql.raw(order === 'desc' ? 'DESC' : 'ASC');

  switch (sort) {
    case 'dueAt':
      // 无截止时间的待办一律排最后，否则它们会占满列表顶部
      return [sql`${todos.dueAt} IS NULL ASC`, sql`${todos.dueAt} ${direction}`];

    case 'priority':
      // high > mid > low 是语义顺序，而字母序恰好是反的（'high' < 'low' < 'mid'）
      return [
        order === 'desc'
          ? sql`CASE ${todos.priority} WHEN 'low' THEN 0 WHEN 'mid' THEN 1 ELSE 2 END DESC`
          : sql`CASE ${todos.priority} WHEN 'high' THEN 0 WHEN 'mid' THEN 1 ELSE 2 END ASC`,
        sql`${todos.createdAt} DESC`,
      ];

    case 'createdAt':
      return [sql`${todos.createdAt} ${direction}`];

    default:
      return [sql`${todos.sortOrder} ${direction}`, sql`${todos.createdAt} ASC`];
  }
}

/**
 * 分页查询待办列表。
 *
 * @param query 已校验的查询参数
 * @param now 当前时间（Unix 毫秒）
 * @returns 当前页的行与符合条件的总数
 */
export function list(query: TodoListQuery, now: number): { rows: TodoRow[]; total: number } {
  const where = and(...buildConditions(query, now));

  const totalRow = getDb().select({ value: count() }).from(todos).where(where).all()[0];
  const total = Number(totalRow?.value ?? 0);

  const rows = getDb()
    .select()
    .from(todos)
    .where(where)
    .orderBy(
      // 附带已完成项时让它们沉底：面板条数有限（pageSize 截断），
      // 未完成的优先占位，剩余空间才轮到今天完成的 ——
      // 正是「空间宽裕时也显示已完成」的实现方式
      ...(query.filter === 'today' && query.includeDoneToday
        ? [sql`${todos.status} = 'done' ASC`]
        : []),
      ...buildOrderBy(query.sort, query.order),
    )
    .limit(query.pageSize)
    .offset((query.page - 1) * query.pageSize)
    .all();

  return { rows, total };
}

/**
 * 统计待办各项计数（一次查询算完，避免 4 次往返）。
 *
 * @param now 当前时间（Unix 毫秒）
 * @returns 各项计数
 */
export function counts(now: number): TodoCounts {
  const dayStart = startOfLocalDay(now);

  const row = getDb()
    .select({
      total: count(),
      done: sql<number>`COALESCE(SUM(CASE WHEN ${todos.status} = 'done' THEN 1 ELSE 0 END), 0)`,
      doing: sql<number>`COALESCE(SUM(CASE WHEN ${todos.status} = 'doing' THEN 1 ELSE 0 END), 0)`,
      overdue: sql<number>`COALESCE(SUM(CASE WHEN ${todos.dueAt} < ${dayStart} AND ${todos.status} <> 'done' THEN 1 ELSE 0 END), 0)`,
      today: sql<number>`COALESCE(SUM(CASE WHEN ${todos.dueAt} < ${dayStart + DAY_MS} AND ${todos.status} <> 'done' THEN 1 ELSE 0 END), 0)`,
    })
    .from(todos)
    .where(and(isNull(todos.deletedAt), isNull(todos.parentId)))
    .all()[0];

  return {
    total: Number(row?.total ?? 0),
    done: Number(row?.done ?? 0),
    doing: Number(row?.doing ?? 0),
    overdue: Number(row?.overdue ?? 0),
    today: Number(row?.today ?? 0),
  };
}

/**
 * 拉取「临近截止」的候选行（顶层、未删、未完成、截止落在窗口内）。
 *
 * 只做 IO 粗筛：窗口边界取自 core 的 `DUE_SOON_WINDOW_MS`（常量单一来源），
 * 「截止必须带时刻」这类业务精判交给 core 的 `isDueSoon` ——
 * 把业务规则塞进 SQL 既没法单测，也会让口径出现第二份。
 *
 * @param now 当前时间（Unix 毫秒）
 * @returns 候选行（截止时间 + 状态）
 */
export function listDueSoonCandidates(
  now: number,
): Array<{ dueAt: number | null; status: string }> {
  return getDb()
    .select({ dueAt: todos.dueAt, status: todos.status })
    .from(todos)
    .where(
      and(
        isNull(todos.deletedAt),
        isNull(todos.parentId),
        sql`${todos.status} <> 'done'`,
        sql`${todos.dueAt} IS NOT NULL`,
        sql`${todos.dueAt} >= ${now}`,
        sql`${todos.dueAt} <= ${now + DUE_SOON_WINDOW_MS}`,
      ),
    )
    .all();
}

/**
 * 取看板统计所需的任务字段。
 *
 * ## 为什么也只看顶层任务
 *
 * 与 `counts()` 保持一致（那里有 `isNull(parentId)`）。这不是随手加的：
 * 侧栏的「已逾期」与看板上的「已逾期」是同一个指标，
 * 两处口径不同会让用户在同一天看到两个不同的数字 ——
 * 而那时他会怀疑整个统计模块，而不是去查是哪一处多算了一层子任务。
 *
 * 软删除的任务同样排除：删掉的任务不该影响完成率。
 *
 * @returns 精简的任务行
 */
export function listForStats(): Array<{
  id: string;
  title: string;
  status: string;
  dueAt: number | null;
  completedAt: number | null;
  createdAt: number;
}> {
  return getDb()
    .select({
      id: todos.id,
      // 标题用于 CSV 导出：只导数字的话用户拿到手仍然没法核对，
      // 而「这个月我到底完成了哪些事」才是导出真正想回答的问题
      title: todos.title,
      status: todos.status,
      dueAt: todos.dueAt,
      completedAt: todos.completedAt,
      createdAt: todos.createdAt,
    })
    .from(todos)
    .where(and(isNull(todos.deletedAt), isNull(todos.parentId)))
    .all();
}

/**
 * 覆盖式设置待办的标签关联。
 *
 * @param todoId 待办 id
 * @param tagIds 目标标签 id（已过滤为真实存在的）
 */
export function setTags(todoId: string, tagIds: readonly string[]): void {
  const db = getDb();
  db.delete(todoTags).where(eq(todoTags.todoId, todoId)).run();

  if (tagIds.length === 0) return;
  db.insert(todoTags)
    .values(tagIds.map((tagId) => ({ todoId, tagId })))
    .run();
}

/**
 * 批量查多条待办的标签 id。
 *
 * 一次查完再用 Map 分组，避免列表页 N+1 查询。
 *
 * @param todoIds 待办 id 列表
 * @returns todoId → 标签 id 数组
 */
export function findTagIdsByTodoIds(todoIds: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  if (todoIds.length === 0) return result;

  const rows = getDb()
    .select({ todoId: todoTags.todoId, tagId: todoTags.tagId })
    .from(todoTags)
    .where(
      sql`${todoTags.todoId} IN (${sql.join(
        todoIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .all();

  for (const row of rows) {
    const list = result.get(row.todoId);
    if (list) list.push(row.tagId);
    else result.set(row.todoId, [row.tagId]);
  }

  return result;
}

/**
 * 批量更新排序位（拖拽落位）。
 *
 * 用事务包住整批：拖拽是「整体重排」语义，
 * 只写成功一半会让顺序出现重复值，后续拖拽行为会变得难以预测。
 *
 * @param items 待更新的排序项
 * @param now 当前时间（Unix 毫秒）
 * @returns 实际更新的行数
 */
export function reorder(
  items: ReadonlyArray<{ id: string; sortOrder: number; parentId?: string | null }>,
  now: number,
): number {
  const db = getDatabase();
  let changed = 0;

  db.exec('BEGIN');
  try {
    for (const item of items) {
      const patch: Partial<TodoInsert> = { sortOrder: item.sortOrder, updatedAt: now };
      if (item.parentId !== undefined) patch.parentId = item.parentId;

      const result = getDb()
        .update(todos)
        .set(patch)
        .where(and(eq(todos.id, item.id), isNull(todos.deletedAt)))
        .run();

      changed += Number(result.changes);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return changed;
}

/**
 * 批量查待办（供搜索结果补齐展示信息）。
 *
 * @param ids 待办 id 列表
 * @returns 待办行列表
 */
export function findManyByIds(ids: readonly string[]): TodoRow[] {
  if (ids.length === 0) return [];
  return getDb()
    .select()
    .from(todos)
    .where(
      and(
        isNull(todos.deletedAt),
        sql`${todos.id} IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      ),
    )
    .all();
}

/**
 * 取全部未删除待办的索引所需字段（重建全文索引时用）。
 *
 * @returns 待办的索引源数据
 */
export function listAllForIndex(): Array<{
  id: string;
  title: string;
  description: string | null;
  updatedAt: number;
}> {
  return getDb()
    .select({
      id: todos.id,
      title: todos.title,
      description: todos.description,
      updatedAt: todos.updatedAt,
    })
    .from(todos)
    .where(isNull(todos.deletedAt))
    .all();
}

/**
 * 取当前最大排序位（新建时排到末尾）。
 *
 * @param parentId 父任务 id；顶层任务传 null
 * @returns 最大 sortOrder；无数据时为 0
 */
export function maxSortOrder(parentId: string | null): number {
  const row = getDb()
    .select({ value: sql<number>`COALESCE(MAX(${todos.sortOrder}), 0)` })
    .from(todos)
    .where(
      and(
        isNull(todos.deletedAt),
        parentId === null ? isNull(todos.parentId) : eq(todos.parentId, parentId),
      ),
    )
    .all()[0];

  return Number(row?.value ?? 0);
}
