import { CreateNotificationInput, IdParam, NotificationListQuery } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as notificationService from '../services/notification.service';

/**
 * 通知中心路由。
 *
 * 八个端点，全是围绕「一条通知」的增删改查加上两个聚合读数。
 * 通知的**产生**主要发生在服务端的定时扫描里（见 notification.service.ts），
 * 这里只暴露 `POST /notifications` 供前端记账（番茄钟结束）。
 *
 * ⚠️ 路由注册顺序：`/notifications/unread-count` 与 `/notifications/summary`
 * 必须**先于**任何 `/notifications/:id` 形式的注册，否则 `unread-count`
 * 会被当成一个 id 匹配掉（Fastify 的静态路由优先级高于参数路由，
 * 因此这里的顺序其实无所谓 —— 但把它写清楚，免得日后有人换路由器踩上去）。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function notificationRoutes(app: AppFastify): Promise<void> {
  /** 列表（`?type=`、`?group=`、`?isRead=`、分页） */
  app.get(
    '/notifications',
    { preHandler: requireAuth, schema: { querystring: NotificationListQuery } },
    (request) => ok(notificationService.listNotifications(request.query)),
  );

  /** 未读数（顶栏红点轮询，建议 30s 间隔） */
  app.get('/notifications/unread-count', { preHandler: requireAuth }, () =>
    ok({ unread: notificationService.getUnreadCount() }),
  );

  /** 未读概览（按分组） */
  app.get('/notifications/summary', { preHandler: requireAuth }, () =>
    ok(notificationService.getSummary()),
  );

  /** 新建通知（前端记账入口） */
  app.post(
    '/notifications',
    { preHandler: requireAuth, schema: { body: CreateNotificationInput } },
    (request, reply) =>
      reply.status(201).send(ok(notificationService.createNotification(request.body))),
  );

  /** 全部已读 */
  app.post('/notifications/read-all', { preHandler: requireAuth }, () =>
    ok({ affected: notificationService.markAllAsRead() }),
  );

  /** 单条已读 */
  app.patch(
    '/notifications/:id/read',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      notificationService.markAsRead(request.params.id);
      return ok({ affected: 1 });
    },
  );

  /** 删除单条 */
  app.delete(
    '/notifications/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      notificationService.removeNotification(request.params.id);
      return ok({ affected: 1 });
    },
  );

  /** 清空全部 */
  app.delete('/notifications', { preHandler: requireAuth }, () =>
    ok({ affected: notificationService.clearAll() }),
  );
}
