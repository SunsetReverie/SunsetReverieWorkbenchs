import { SearchQuery } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as searchService from '../services/search.service';

/**
 * 全局搜索路由。
 *
 * 供顶栏命令面板（⌘K）使用。响应里带回 `tookMs`，
 * 便于确认「本地 FTS5 检索是即时的」—— 这个数字在排查性能时很有用，
 * 也提醒调用方不必自己加防抖到几百毫秒。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function searchRoutes(app: AppFastify): Promise<void> {
  /** 跨实体搜索 */
  app.get('/search', { preHandler: requireAuth, schema: { querystring: SearchQuery } }, (request) =>
    ok(searchService.search(request.query)),
  );

  /**
   * 重建索引。
   *
   * 属于运维接口而不是日常接口：首次升级、分词方案变更、
   * 或怀疑索引损坏时调用。放在路由里而不是只做脚本，
   * 是为了在桌面端（没有命令行）也能触发。
   */
  app.post('/search/reindex', { preHandler: requireAuth }, () => ok(searchService.reindexAll()));
}
