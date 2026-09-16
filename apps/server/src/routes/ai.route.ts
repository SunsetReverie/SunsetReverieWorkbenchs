import { encodeSseComment, encodeSseEvent } from '@workbench/core';
import {
  AbortInput,
  CreateChatSessionInput,
  IdParam,
  SendMessageInput,
  ChatSessionListQuery,
  UpdateChatSessionInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as aiService from '../services/ai.service';

/**
 * AI 助手路由。
 *
 * `/ai/chat` 是全项目唯一的 **SSE 长连接**接口，因此它的写法与其它接口完全不同：
 * 需要 `reply.hijack()` 自己接管响应，需要心跳防止中间层断连，
 * 需要在客户端断开时中止上游。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function aiRoutes(app: AppFastify): Promise<void> {
  /** 心跳间隔：15 秒。太长的间隔会被某些中间层判定为空闲连接而掐断 */
  const HEARTBEAT_MS = 15_000;

  /* ---------- 会话管理 ---------- */

  app.get(
    '/ai/sessions',
    { preHandler: requireAuth, schema: { querystring: ChatSessionListQuery } },
    (request) => ok(aiService.listSessions(request.query)),
  );

  app.post(
    '/ai/sessions',
    { preHandler: requireAuth, schema: { body: CreateChatSessionInput } },
    (request, reply) => reply.status(201).send(ok(aiService.createSession(request.body.title))),
  );

  app.patch(
    '/ai/sessions/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateChatSessionInput } },
    (request) => ok(aiService.renameSession(request.params.id, request.body.title)),
  );

  app.delete(
    '/ai/sessions/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      aiService.deleteSession(request.params.id);
      return okEmpty();
    },
  );

  app.get(
    '/ai/sessions/:id/messages',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => ok(aiService.getMessages(request.params.id)),
  );

  app.post(
    '/ai/sessions/:id/export',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => ok(aiService.exportSession(request.params.id)),
  );

  /* ---------- 中断生成 ---------- */

  app.post('/ai/chat/abort', { preHandler: requireAuth, schema: { body: AbortInput } }, (request) =>
    ok({ aborted: aiService.abortGeneration(request.body.messageId) }),
  );

  /* ---------- 流式对话 ---------- */

  /**
   * 发送消息并以 SSE 流式接收回复。
   *
   * 响应头三个都是必需的：
   * - `Content-Type: text/event-stream`：浏览器据此走 EventSource 语义；
   * - `Cache-Control: no-cache, no-transform`：**`no-transform` 不能少** ——
   *   某些反向代理会「优化」响应体（压缩、缓冲、改写），那会破坏 SSE 的分帧；
   * - `X-Accel-Buffering: no`：nginx 默认会缓冲，导致所有事件在结束时一次性到达，
   *   流式就白做了。
   */
  app.post(
    '/ai/chat',
    { preHandler: requireAuth, schema: { body: SendMessageInput } },
    async (request, reply) => {
      // 接管响应：后续由我们自己写 SSE，Fastify 不再参与
      reply.hijack();

      const raw = reply.raw;
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      const controller = new AbortController();

      /**
       * 客户端断开 → 中止上游。
       *
       * 这一条不移除的话，用户关掉页面后服务端仍会继续从上游拉数据、
       * 继续计费、继续写库 —— 而那份回复再也没人看得到。
       */
      raw.on('close', () => controller.abort());

      const heartbeat = setInterval(() => {
        // 连接已断时 write 会抛错，直接忽略
        try {
          raw.write(encodeSseComment('ping'));
        } catch {
          // 忽略：下一个事件或 close 会自然收尾
        }
      }, HEARTBEAT_MS);

      try {
        await aiService.streamChat(request.body, controller, {
          onMeta: (payload) => raw.write(encodeSseEvent('meta', payload)),
          onReasoning: (text) => raw.write(encodeSseEvent('reasoning', { text })),
          onDelta: (text) => raw.write(encodeSseEvent('delta', { text })),
          onDone: (payload) => raw.write(encodeSseEvent('done', payload)),
          onError: (payload) => raw.write(encodeSseEvent('error', payload)),
        });
      } catch (error) {
        // streamChat 内部已把可预期错误转成了 error 事件；能到这里的是意外情况
        // （比如会话不存在）。仍用 error 事件回传，因为响应头已经发出去了，
        // 此时改状态码是不可能的 —— 要保证客户端总能收到一个「有结论」的事件
        request.log.error({ err: error }, 'AI 流式对话异常');
        raw.write(
          encodeSseEvent('error', {
            kind: 'upstream',
            message: '对话失败，请稍后重试',
            retryable: true,
          }),
        );
      } finally {
        clearInterval(heartbeat);
        raw.end();
      }
    },
  );
}
