import { isDueSoon, progressFromCounts } from '@workbench/core';
import {
  ERROR_CODES,
  type CreateTodoInput,
  type Paginated,
  type ReorderTodoInput,
  type Todo,
  type TodoDetail,
  type TodoListQuery,
  type TodoStats,
  type ToggleTodoResult,
  type UpdateTodoInput,
} from '@workbench/shared';
import { AppError, errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as tagRepo from '../repositories/tag.repo';
import * as todoRepo from '../repositories/todo.repo';
import { indexEntity, unindexEntity } from './search.service';

/**
 * 待办服务。
 *
 * 职责边界：业务规则里的**可计算部分**（逾期判定、进度百分比）放在
 * `packages/core` 的纯函数里，本层只负责编排 IO 与抛业务异常。
 */

/**
 * 行 + 标签 → DTO。
 *
 * @param row 待办行
 * @param tagIds 关联标签 id
 * @returns 对外的待办对象
 */
function toDto(
  row: todoRepo.TodoRow,
  tagIds: readonly string[],
  subtasks: { total: number; done: number },
): Todo {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status as Todo['status'],
    priority: row.priority as Todo['priority'],
    dueAt: row.dueAt,
    completedAt: row.completedAt,
    parentId: row.parentId,
    sortOrder: row.sortOrder,
    tagIds: [...tagIds],
    subtaskTotal: subtasks.total,
    subtaskDone: subtasks.done,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 批量转 DTO（一次性补齐标签与子任务进度，避免 N+1）。
 *
 * 两次批量查询而不是每条一次：列表一页几十条，逐条查就是几十次往返。
 *
 * @param rows 待办行列表
 * @returns DTO 列表
 */
function toDtoList(rows: todoRepo.TodoRow[]): Todo[] {
  const ids = rows.map((row) => row.id);
  const tagMap = todoRepo.findTagIdsByTodoIds(ids);
  const subtaskMap = todoRepo.countSubtasksByParentIds(ids);

  return rows.map((row) =>
    toDto(row, tagMap.get(row.id) ?? [], subtaskMap.get(row.id) ?? { total: 0, done: 0 }),
  );
}

/**
 * 校验父任务是否可用。
 *
 * **只支持一层子任务**（见 docs/数据库设计.md §2.3）：
 * 多层嵌套在 UI 上是无底洞，统计口径也会变得无法解释。
 * 因此若父任务自身已有 parentId，直接拒绝而不是默默压平 ——
 * 静默修正会让调用方以为层级生效了。
 *
 * @param parentId 父任务 id
 * @returns 父任务行
 * @throws AppError(VALIDATION_FAILED) 父任务不存在或它本身是子任务
 */
function assertValidParent(parentId: string): todoRepo.TodoRow {
  const parent = todoRepo.findById(parentId);
  if (!parent) throw errors.validation('父任务不存在');

  if (parent.parentId !== null) {
    throw errors.validation('子任务只支持一层：不能把任务挂在另一个子任务下');
  }

  return parent;
}

/**
 * 过滤出真实存在的标签 id。
 *
 * 不存在的标签静默忽略而不报错：调用方（尤其是「顺手带上一批标签」的
 * 自动化流程）不该因为其中一个标签已被删除而整体失败。
 *
 * @param tagIds 候选标签 id
 * @returns 真实存在的 id
 */
function normalizeTagIds(tagIds: readonly string[] | undefined): string[] {
  if (!tagIds || tagIds.length === 0) return [];
  // scope 条件同时挡住跨域引用：把笔记标签挂到待办上会被静默剔除
  return tagRepo.filterExistingIds('todo', [...new Set(tagIds)]);
}

/**
 * 分页查询待办。
 *
 * @param query 已校验的查询参数
 * @returns 分页结果
 */
export function listTodos(query: TodoListQuery): Paginated<Todo> {
  const { rows, total } = todoRepo.list(query, Date.now());
  return { list: toDtoList(rows), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 读取单条待办（**不含**子任务）。
 *
 * 单独抽出来是因为创建/更新/切换都要回读一次结果，
 * 而那些接口的契约是 `Todo`。若它们直接复用 `getTodo`（返回 `TodoDetail`），
 * 响应里会多出一个契约里没有的 `subtasks` 字段 ——
 * 类型上能过（结构子类型允许多余属性），但前端拿到的形状与文档不一致，
 * 时间一长就会有人依赖上这个「不存在于契约里」的字段。
 *
 * @param id 待办 id
 * @returns 待办对象
 * @throws AppError(NOT_FOUND) 待办不存在
 */
function readTodo(id: string): Todo {
  const row = todoRepo.findById(id);
  if (!row) throw errors.notFound('待办');

  const tagIds = todoRepo.findTagIdsByTodoIds([id]).get(id) ?? [];

  // 单条走逐条统计即可（只有一条，谈不上 N+1）
  return toDto(row, tagIds, todoRepo.countSubtasks(id));
}

/**
 * 查待办详情（含子任务）。
 *
 * @param id 待办 id
 * @returns 详情
 * @throws AppError(NOT_FOUND) 待办不存在
 */
export function getTodo(id: string): TodoDetail {
  return { ...readTodo(id), subtasks: toDtoList(todoRepo.findByParentId(id)) };
}

/**
 * 创建待办。
 *
 * @param input 创建入参
 * @returns 新建的待办
 * @throws AppError(VALIDATION_FAILED) 父任务非法
 */
export function createTodo(input: CreateTodoInput): Todo {
  const now = Date.now();

  if (input.parentId) assertValidParent(input.parentId);

  const parentId = input.parentId ?? null;
  const tagIds = normalizeTagIds(input.tagIds);

  const row: todoRepo.TodoInsert = {
    id: ulid(now),
    title: input.title,
    description: input.description ?? null,
    status: 'todo',
    priority: input.priority,
    dueAt: input.dueAt ?? null,
    completedAt: null,
    parentId,
    // 排到末尾：新任务插在顶部会打乱用户已经建立的空间记忆
    sortOrder: todoRepo.maxSortOrder(parentId) + 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  todoRepo.insert(row);
  if (tagIds.length > 0) todoRepo.setTags(row.id, tagIds);

  // 同步全文索引：所有写入路径都必须走这一步，
  // 漏掉的表现为「新建的待办搜不到」，而搜索本身看起来完全正常
  indexEntity('todo', row.id, row.title, row.description ?? '', now);

  // 重新读一次而不是把入参拼成 TodoRow：数据库可能规范化过默认值，
  // 拼出来的「假行」与真实存储不一致时，调用方会拿到一个不存在的状态
  return readTodo(row.id);
}

/**
 * 更新待办。
 *
 * @param id 待办 id
 * @param input 更新入参
 * @returns 更新后的待办
 * @throws AppError(NOT_FOUND) 待办不存在
 * @throws AppError(CONFLICT) 乐观锁失败（期间已被其它操作修改）
 */
export function updateTodo(id: string, input: UpdateTodoInput): Todo {
  const existing = todoRepo.findById(id);
  if (!existing) throw errors.notFound('待办');

  const { expectedUpdatedAt, tagIds, ...patch } = input;
  const now = Date.now();

  const row: Partial<todoRepo.TodoInsert> = { updatedAt: now };

  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.priority !== undefined) row.priority = patch.priority;
  if (patch.dueAt !== undefined) row.dueAt = patch.dueAt;
  if (patch.sortOrder !== undefined) row.sortOrder = patch.sortOrder;

  if (patch.status !== undefined && patch.status !== existing.status) {
    row.status = patch.status;
    // 完成时间由状态推导，不允许前端直接写 —— 否则会出现「已完成但没有完成时间」
    // 或「未完成却有完成时间」这类统计上无法解释的数据
    row.completedAt = patch.status === 'done' ? now : null;
  }

  const updated = todoRepo.update(id, row, expectedUpdatedAt);
  if (!updated) {
    // 走到这里只有两种可能：期间被删了，或版本号不匹配
    throw new AppError(ERROR_CODES.CONFLICT, '这条待办刚刚被修改过，请刷新后再操作');
  }

  if (tagIds !== undefined) {
    todoRepo.setTags(id, normalizeTagIds(tagIds));
  }

  const saved = readTodo(id);
  indexEntity('todo', saved.id, saved.title, saved.description ?? '', saved.updatedAt);
  return saved;
}

/**
 * 切换完成态。
 *
 * @param id 待办 id
 * @returns 更新后的待办，以及「有未完成子任务」这类提示
 * @throws AppError(NOT_FOUND) 待办不存在
 */
export function toggleTodo(id: string): ToggleTodoResult {
  const existing = todoRepo.findById(id);
  if (!existing) throw errors.notFound('待办');

  const nextStatus = existing.status === 'done' ? 'todo' : 'done';
  const todo = updateTodo(id, { status: nextStatus });

  let warning: string | null = null;
  if (nextStatus === 'done') {
    // 父任务完成但有子任务未完成 —— 这属于**正常流程**而非错误，
    // 因此用 warning 字段回传，而不是拒绝操作或抛异常。
    // 也刻意**不**自动把子任务标记完成：那会悄悄改掉用户没确认的数据
    const { total, done } = todoRepo.countSubtasks(id);
    if (total > 0 && done < total) {
      warning = `还有 ${total - done} 个子任务未完成`;
    }
  }

  return { todo, warning };
}

/**
 * 软删除待办（连同子任务）。
 *
 * @param id 待办 id
 * @throws AppError(NOT_FOUND) 待办不存在
 */
export function deleteTodo(id: string): void {
  const existing = todoRepo.findById(id);
  if (!existing) throw errors.notFound('待办');

  // softDelete 会连同子任务一起软删，返回被删的 id 列表 ——
  // **每一个**都要清索引，只清父任务会让子任务残留成「搜得到但打不开」
  for (const deletedId of todoRepo.softDelete(id, Date.now())) {
    unindexEntity('todo', deletedId);
  }
}

/**
 * 批量更新排序位。
 *
 * @param input 排序入参
 * @returns 实际更新的条目数
 * @throws AppError(VALIDATION_FAILED) 试图把任务挂到子任务下
 */
export function reorderTodos(input: ReorderTodoInput): number {
  for (const item of input.items) {
    if (item.parentId) assertValidParent(item.parentId);
  }
  return todoRepo.reorder(input.items, Date.now());
}

/**
 * 待办统计。
 *
 * 进度百分比由 `packages/core` 的纯函数计算 —— 前端展示同一个数字时
 * 用的是同一个函数，避免「侧栏 60%、仪表盘 58%」这类对不上的情况。
 *
 * @returns 统计结果
 */
export function getStats(): TodoStats {
  const now = Date.now();
  const counts = todoRepo.counts(now);

  // 临近截止：repo 已按窗口粗筛，「带时刻才算」的精判在 core（单一口径）。
  // 粗筛已排除 done，这里收窄字面量只是为了让 isDueSoon 的参数类型准确
  const dueSoon = todoRepo
    .listDueSoonCandidates(now)
    .filter((row) => isDueSoon(row.dueAt, now, row.status === 'doing' ? 'doing' : 'todo')).length;

  return {
    // 这里拿到的是 SQL 聚合结果（两个计数），因此用计数版本的纯函数，
    // 而不是把结果「还原」成一个数组再传给 summarizeProgress
    progress: progressFromCounts(counts.done, counts.total),
    counts: {
      doing: counts.doing,
      overdue: counts.overdue,
      done: counts.done,
      today: counts.today,
      dueSoon,
    },
    tagCloud: tagRepo.listWithUsage().map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      usageCount: Number(row.usageCount),
    })),
  };
}
