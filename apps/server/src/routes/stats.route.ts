import { StatsDaysQuery, StatsRangeQuery, StatsWeeksQuery } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as statsService from '../services/stats.service';

/**
 * 数据看板路由。
 *
 * 六个端点全部是**只读聚合**，没有任何写操作 —— 看板是「看」的地方。
 * 聚合逻辑在 `services/stats.service.ts` 取数、`packages/core/src/stats/`
 * 计算（纯函数、有单测），这里只做参数校验与转发。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function statsRoutes(app: AppFastify): Promise<void> {
  /** 概览卡片（`range=week|month|year`） */
  app.get(
    '/stats/overview',
    { preHandler: requireAuth, schema: { querystring: StatsRangeQuery } },
    (request) => ok(statsService.getOverview(request.query.range)),
  );

  /** 每日专注柱状图（`?days=7`） */
  app.get(
    '/stats/focus-daily',
    { preHandler: requireAuth, schema: { querystring: StatsDaysQuery } },
    (request) => ok(statsService.getFocusDaily(request.query.days)),
  );

  /** 待办完成率 */
  app.get(
    '/stats/todo-completion',
    { preHandler: requireAuth, schema: { querystring: StatsRangeQuery } },
    (request) => ok(statsService.getTodoCompletion(request.query.range)),
  );

  /** 按标签的时间分布 */
  app.get(
    '/stats/time-distribution',
    { preHandler: requireAuth, schema: { querystring: StatsRangeQuery } },
    (request) => ok(statsService.getTimeDistribution(request.query.range)),
  );

  /** 专注热力图（`?weeks=14`） */
  app.get(
    '/stats/focus-heatmap',
    { preHandler: requireAuth, schema: { querystring: StatsWeeksQuery } },
    (request) => ok(statsService.getFocusHeatmap(request.query.weeks)),
  );

  /**
   * 导出 CSV。
   *
   * 这个端点返回的**不是 JSON**，因此不走 `ok()` 包装：
   * 浏览器直接下载文件时拿到 `{"code":0,...}` 是没法用的。
   * 响应头按 RFC 4180 与浏览器的下载习惯设置：
   *
   * - `Content-Type` 带 `charset=utf-8`（正文里有中文）；
   * - `Content-Disposition` 用 `attachment` + 文件名，
   *   且文件名用 `filename*=UTF-8''` 形式 —— 中文文件名按
   *   `filename=` 直接写会在部分浏览器里变成乱码或被截断。
   */
  app.get(
    '/stats/export.csv',
    { preHandler: requireAuth, schema: { querystring: StatsRangeQuery } },
    (request, reply) => {
      const { fileName, content } = statsService.exportCsv(request.query.range);

      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="stats.csv"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        )
        .send(content);
    },
  );
}
