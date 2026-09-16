import {
  CreateSessionInput,
  IdParam,
  SessionListQuery,
  StatsQuery,
  UpdateSessionInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as pomodoroService from '../services/pomodoro.service';

/**
 * 番茄钟路由。
 *
 * 只有四个端点，因为它们对应的是**记账**而不是计时：
 * 开始记录、结束记录、查当天记录、查统计。
 * 计时器本身在客户端，服务端不参与 —— 见 pomodoro.service.ts 的说明。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function pomodoroRoutes(app: AppFastify): Promise<void> {
  /** 会话列表（默认今日；支持 `date=YYYY-MM-DD` 或 from/to） */
  app.get(
    '/pomodoro/sessions',
    { preHandler: requireAuth, schema: { querystring: SessionListQuery } },
    (request) => ok(pomodoroService.listSessions(request.query)),
  );

  /** 创建会话（阶段开始时） */
  app.post(
    '/pomodoro/sessions',
    { preHandler: requireAuth, schema: { body: CreateSessionInput } },
    (request, reply) => reply.status(201).send(ok(pomodoroService.createSession(request.body))),
  );

  /** 更新会话（阶段结束时） */
  app.patch(
    '/pomodoro/sessions/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateSessionInput } },
    (request) => ok(pomodoroService.updateSession(request.params.id, request.body)),
  );

  /** 本周专注（仪表盘卡片：含环比与补齐的 7 天） */
  app.get('/pomodoro/weekly', { preHandler: requireAuth }, () => ok(pomodoroService.weeklyFocus()));

  /** 统计（`range=today|week|month`） */
  app.get(
    '/pomodoro/stats',
    { preHandler: requireAuth, schema: { querystring: StatsQuery } },
    (request) => ok(pomodoroService.getStats(request.query.range)),
  );
}
