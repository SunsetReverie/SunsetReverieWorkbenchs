import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import { getSettings, patchSettings } from '../services/settings.service';

/**
 * 配置中心路由。
 *
 * `GET` 返回**合并默认值后的完整对象**（前端不必到处写兜底）；
 * `PATCH` 逐项校验，未知键直接拒绝。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function settingsRoutes(app: AppFastify): Promise<void> {
  /** 读取全部设置 */
  app.get('/settings', { preHandler: requireAuth }, () => ok(getSettings()));

  /** 局部更新设置（请求体形如 `{ 'appearance.theme': 'dark' }`） */
  app.patch('/settings', { preHandler: requireAuth }, (request) => {
    return ok(patchSettings(request.body));
  });
}
