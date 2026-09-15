import { CreateTagInput, IdParam, UpdateTagInput } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as tagService from '../services/tag.service';

/**
 * 标签路由。
 *
 * 标签跨模块共用（待办 / 笔记 / 收藏），因此挂在顶层 `/tags` 而不是
 * `/todos/tags` —— 后者会在笔记模块接入时被迫再复制一份。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function tagRoutes(app: AppFastify): Promise<void> {
  /** 全部标签（含使用次数，按用量倒序） */
  app.get('/tags', { preHandler: requireAuth }, () => ok(tagService.listTags()));

  /** 创建标签 */
  app.post(
    '/tags',
    { preHandler: requireAuth, schema: { body: CreateTagInput } },
    (request, reply) => reply.status(201).send(ok(tagService.createTag(request.body))),
  );

  /** 改名 / 改色 */
  app.patch(
    '/tags/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateTagInput } },
    (request) => ok(tagService.updateTag(request.params.id, request.body)),
  );

  /** 删除标签（只解除关联，不删除实体） */
  app.delete('/tags/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) => {
    tagService.deleteTag(request.params.id);
    return okEmpty();
  });
}
