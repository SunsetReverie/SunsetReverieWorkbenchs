import {
  CreateScheduleInput,
  ScheduleIdParam,
  ScheduleListQuery,
  UpdateScheduleInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as scheduleService from '../services/schedule.service';

/**
 * 日程路由。
 *
 * 写操作用 POST / PATCH 对应「新建」与「局部修改」；
 * 日期区间只放在 GET 列表上，详情与删除都用 id 定位。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function scheduleRoutes(app: AppFastify): Promise<void> {
  /** 日程列表（日期倒序，可按 from/to 过滤） */
  app.get(
    '/schedules',
    { preHandler: requireAuth, schema: { querystring: ScheduleListQuery } },
    (request) => ok(scheduleService.list(request.query)),
  );

  /** 单条日程 */
  app.get(
    '/schedules/:id',
    { preHandler: requireAuth, schema: { params: ScheduleIdParam } },
    (request) => ok(scheduleService.getById(request.params.id)),
  );

  /** 新建日程 */
  app.post(
    '/schedules',
    { preHandler: requireAuth, schema: { body: CreateScheduleInput } },
    (request) => ok(scheduleService.create(request.body)),
  );

  /** 局部更新日程 */
  app.patch(
    '/schedules/:id',
    { preHandler: requireAuth, schema: { params: ScheduleIdParam, body: UpdateScheduleInput } },
    (request) => ok(scheduleService.update(request.params.id, request.body)),
  );

  /** 删除日程 */
  app.delete(
    '/schedules/:id',
    { preHandler: requireAuth, schema: { params: ScheduleIdParam } },
    (request) => {
      scheduleService.remove(request.params.id);
      return ok({ id: request.params.id });
    },
  );
}
