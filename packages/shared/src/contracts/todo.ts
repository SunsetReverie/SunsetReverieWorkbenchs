import { z } from 'zod';
import { PaginationQuery } from './common';

/**
 * 待办契约。
 *
 * 表结构与业务规则见 docs/数据库设计.md §2.3：
 * 到期展示态（逾期 / 今天 / 明天）与进度计算属于**业务规则**，
 * 实现落在 `packages/core`（纯函数，可单测），前后端共享同一份判定。
 */

/** 待办状态 */
export const TODO_STATUSES = ['todo', 'doing', 'done'] as const;

/** 优先级 */
export const TODO_PRIORITIES = ['high', 'mid', 'low'] as const;

/** 待办状态枚举 */
export const TodoStatus = z.enum(TODO_STATUSES);
export type TodoStatus = z.infer<typeof TodoStatus>;

/** 优先级枚举 */
export const TodoPriority = z.enum(TODO_PRIORITIES);
export type TodoPriority = z.infer<typeof TodoPriority>;

/** 待办实体（已装配标签） */
export const Todo = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  status: TodoStatus,
  priority: TodoPriority,
  /** 截止时间（Unix 毫秒）；null 表示无截止 */
  dueAt: z.number().int().nullable(),
  /** 完成时间；未完成时为 null */
  completedAt: z.number().int().nullable(),
  /** 父任务 id；非空表示这是子任务（只支持一层） */
  parentId: z.string().nullable(),
  /** 手动排序位；同层内升序 */
  sortOrder: z.number().int(),
  /** 关联标签 id */
  tagIds: z.array(z.string()),
  /**
   * 子任务进度。
   *
   * 放在 `Todo` 里而不是只放列表专用的类型上，是为了让**每个**返回待办的
   * 地方形状一致：创建、更新、切换、列表、详情都带这两个字段。
   * 只放列表的话，切换完一个子任务之后父任务那一行的进度就得靠前端
   * 自己猜（或者再拉一次列表），而这类「自己猜」的逻辑迟早会与真实值不一致。
   *
   * 子任务自身的这两个值恒为 0（只支持一层）。
   */
  subtaskTotal: z.number().int().nonnegative(),
  subtaskDone: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type Todo = z.infer<typeof Todo>;

/**
 * 待办详情（多一层子任务）。
 *
 * 单独定义而不是给 `Todo` 加可选的 `subtasks`：列表接口**不返回**子任务，
 * 若字段可选，调用方每次都得判空，久了就会写出「以为有子任务」的代码。
 */
export const TodoDetail = Todo.extend({
  subtasks: z.array(Todo),
});
export type TodoDetail = z.infer<typeof TodoDetail>;

/**
 * 把查询串里的布尔值解析成真正的 boolean。
 *
 * 不能用 `z.coerce.boolean()`：它会把字符串 `"false"` 也转成 `true`
 * （非空字符串即真值），于是 `?includeSubtasks=false` 反而打开了开关。
 * 这类「看起来能跑但语义相反」的默认行为必须显式处理。
 */
const booleanQuery = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((value) => value === true || value === 'true' || value === '1');

/** 列表筛选维度（对应设计稿的筛选胶囊） */
export const TODO_FILTERS = ['all', 'today', 'overdue', 'important', 'doing', 'done'] as const;

/** 排序字段 */
export const TODO_SORTS = ['sortOrder', 'dueAt', 'priority', 'createdAt'] as const;

/** 列表查询参数 */
export const TodoListQuery = PaginationQuery.extend({
  /** 筛选维度 */
  filter: z.enum(TODO_FILTERS).default('all'),
  /** 优先级筛选 */
  priority: TodoPriority.optional(),
  /** 关键词（匹配标题与描述） */
  q: z.string().trim().max(200).optional(),
  /** 标签筛选，逗号分隔的 id 列表（命中任一即可） */
  tagIds: z.string().max(1000).optional(),
  /** 只取该时间点之前到期的 */
  dueBefore: z.coerce.number().int().optional(),
  /** 是否包含子任务（默认只返回顶层任务） */
  includeSubtasks: booleanQuery.default(false),
  /**
   * today 筛选是否附带「今天完成的」任务（默认不带）。
   *
   * 仪表盘的「今日待办」用它：面板空间宽裕时已完成项也要露面，
   * 而不是勾完一刷新就消失。待办页的「今天」页签保持默认 ——
   * 那里的列表要和页签计数（未完成口径）对得上。
   */
  includeDoneToday: booleanQuery.default(false),
  /** 排序字段 */
  sort: z.enum(TODO_SORTS).default('sortOrder'),
  /** 排序方向 */
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type TodoListQuery = z.infer<typeof TodoListQuery>;

/** 创建待办 */
export const CreateTodoInput = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(200),
  description: z.string().max(5000).nullable().optional(),
  priority: TodoPriority.default('mid'),
  dueAt: z.number().int().nullable().optional(),
  /** 关联标签 id（服务端会忽略不存在的 id，保持幂等） */
  tagIds: z.array(z.string()).max(20).optional(),
  /** 父任务 id；服务端会校验「父任务本身不能是子任务」 */
  parentId: z.string().nullable().optional(),
});
export type CreateTodoInput = z.infer<typeof CreateTodoInput>;

/** 更新待办（局部） */
export const UpdateTodoInput = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(5000).nullable().optional(),
  status: TodoStatus.optional(),
  priority: TodoPriority.optional(),
  dueAt: z.number().int().nullable().optional(),
  tagIds: z.array(z.string()).max(20).optional(),
  sortOrder: z.number().int().optional(),
  /**
   * 乐观锁：前端回传读取时拿到的 `updatedAt`，不一致说明期间已被别处改过。
   * 不传则不校验（用于「只改一个开关」这类无冲突风险的场景）。
   */
  expectedUpdatedAt: z.number().int().optional(),
});
export type UpdateTodoInput = z.infer<typeof UpdateTodoInput>;

/** 批量排序（拖拽落位） */
export const ReorderTodoInput = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        sortOrder: z.number().int(),
        /** 同时改父级（拖到另一个任务下） */
        parentId: z.string().nullable().optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type ReorderTodoInput = z.infer<typeof ReorderTodoInput>;

/** 切换完成态的结果 */
export const ToggleTodoResult = z.object({
  todo: Todo,
  /**
   * 提示信息（如「还有 2 个子任务未完成」）。
   * 注意这是**正常流程**而非错误 —— 父任务标记完成时子任务未完成很常见，
   * 不应该阻止操作，只需要提醒。
   */
  warning: z.string().nullable(),
});
export type ToggleTodoResult = z.infer<typeof ToggleTodoResult>;

/** 待办统计（侧栏与仪表盘共用） */
export const TodoStats = z.object({
  /** 顶层任务完成度 */
  progress: z.object({
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
    percent: z.number().int().min(0).max(100),
  }),
  /** 各类计数 */
  counts: z.object({
    doing: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    done: z.number().int().nonnegative(),
    today: z.number().int().nonnegative(),
    /** 临近截止：带时刻的截止、尚未过期、剩余 ≤ 2 小时（口径见 core 的 isDueSoon） */
    dueSoon: z.number().int().nonnegative(),
  }),
  /** 标签云（按用量倒序） */
  tagCloud: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      color: z.string().nullable(),
      usageCount: z.number().int().nonnegative(),
    }),
  ),
});
export type TodoStats = z.infer<typeof TodoStats>;
