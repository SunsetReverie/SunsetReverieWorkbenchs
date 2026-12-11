import {
  CreatePasswordInput,
  PasswordIdParam,
  PasswordListQuery,
  UpdatePasswordInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as passwordService from '../services/password.service';

/**
 * 密码管理器路由。
 *
 * 读写都走登录保护；列表上的 q / category 只做筛选，
 * 密码原文不会被用于搜索（见 password.service.ts）。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function passwordRoutes(app: AppFastify): Promise<void> {
  /** 密码列表（可按关键词与分类筛选） */
  app.get(
    '/passwords',
    { preHandler: requireAuth, schema: { querystring: PasswordListQuery } },
    (request) => ok(passwordService.list(request.query)),
  );

  /** 单条记录 */
  app.get(
    '/passwords/:id',
    { preHandler: requireAuth, schema: { params: PasswordIdParam } },
    (request) => ok(passwordService.getById(request.params.id)),
  );

  /** 新建记录 */
  app.post(
    '/passwords',
    { preHandler: requireAuth, schema: { body: CreatePasswordInput } },
    (request) => ok(passwordService.create(request.body)),
  );

  /** 局部更新记录 */
  app.patch(
    '/passwords/:id',
    { preHandler: requireAuth, schema: { params: PasswordIdParam, body: UpdatePasswordInput } },
    (request) => ok(passwordService.update(request.params.id, request.body)),
  );

  /** 删除记录 */
  app.delete(
    '/passwords/:id',
    { preHandler: requireAuth, schema: { params: PasswordIdParam } },
    (request) => {
      passwordService.remove(request.params.id);
      return ok({ id: request.params.id });
    },
  );
}
