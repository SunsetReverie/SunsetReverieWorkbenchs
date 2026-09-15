import {
  CreateTodoInput,
  IdParam,
  ReorderTodoInput,
  TodoListQuery,
  UpdateTodoInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as todoService from '../services/todo.service';

/**
 * 待办路由。
 *
 * 声明顺序上把静态段（`/todos/stats`、`/todos/reorder`）写在参数段
 * （`/todos/:id`）前面：Fastify 的路由树本身就能区分静态与参数段，
 * 顺序不影响匹配，但按「具体 → 泛化」排列读起来不容易看漏。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function todoRoutes(app: AppFastify): Promise<void> {
  /** 列表（支持筛选、搜索、标签、分页） */
  app.get(
    '/todos',
    { preHandler: requireAuth, schema: { querystring: TodoListQuery } },
    (request) => ok(todoService.listTodos(request.query)),
  );

  /** 统计：进度、各类计数、标签云 */
  app.get('/todos/stats', { preHandler: requireAuth }, () => ok(todoService.getStats()));

  /** 拖拽排序（批量写 sortOrder，必要时同时改父级） */
  app.post(
    '/todos/reorder',
    { preHandler: requireAuth, schema: { body: ReorderTodoInput } },
    (request) => ok({ updated: todoService.reorderTodos(request.body) }),
  );

  /** 详情（含子任务与标签） */
  app.get('/todos/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) =>
    ok(todoService.getTodo(request.params.id)),
  );

  /** 创建 */
  app.post(
    '/todos',
    { preHandler: requireAuth, schema: { body: CreateTodoInput } },
    (request, reply) => reply.status(201).send(ok(todoService.createTodo(request.body))),
  );

  /** 更新（可传 expectedUpdatedAt 做乐观锁） */
  app.patch(
    '/todos/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateTodoInput } },
    (request) => ok(todoService.updateTodo(request.params.id, request.body)),
  );

  /** 软删除（级联软删子任务） */
  app.delete('/todos/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) => {
    todoService.deleteTodo(request.params.id);
    return okEmpty();
  });

  /** 切换完成态；有未完成子任务时响应带 warning */
  app.post(
    '/todos/:id/toggle',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => ok(todoService.toggleTodo(request.params.id)),
  );
}
