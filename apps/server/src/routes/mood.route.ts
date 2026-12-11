import { MoodDateParam, MoodListQuery, SaveMoodInput } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as moodService from '../services/mood.service';

/**
 * 今日心情路由。
 *
 * 写操作用 POST 而不是 PUT：语义是「提交一次今日心情」，
 * 服务端按日期决定覆盖，不要求客户端先知道资源是否已存在。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function moodRoutes(app: AppFastify): Promise<void> {
  /** 服务端当天的记录（静态路径必须写在 `/moods/:date` 之前） */
  app.get('/moods/today', { preHandler: requireAuth }, () => ok(moodService.today()));

  /** 历史列表（日期倒序，最多 100 条） */
  app.get(
    '/moods',
    { preHandler: requireAuth, schema: { querystring: MoodListQuery } },
    (request) => ok(moodService.list(request.query)),
  );

  /** 指定日期的一条记录 */
  app.get(
    '/moods/:date',
    { preHandler: requireAuth, schema: { params: MoodDateParam } },
    (request) => ok(moodService.getByDate(request.params.date)),
  );

  /** 保存心情；同一天覆盖 */
  app.post('/moods', { preHandler: requireAuth, schema: { body: SaveMoodInput } }, (request) =>
    ok(moodService.save(request.body)),
  );
}
