import { encodeSseComment, encodeSseEvent } from '@workbench/core';
import {
  AbortInput,
  ConfirmInvocationInput,
  CreateChatSessionInput,
  CreateMemoryInput,
  FetchModelsInput,
  IdParam,
  SendMessageInput,
  ChatSessionListQuery,
  ToolListQuery,
  UpdateChatSessionInput,
} from '@workbench/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ServerResponse } from 'node:http';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as aiMemoryService from '../services/ai-memory.service';
import * as aiService from '../services/ai.service';
import * as aiToolService from '../services/ai-tool.service';

/** SSE 流句柄（见 openSseStream） */
interface SseStream {
  raw: ServerResponse;
  controller: AbortController;
  hooks: aiService.ChatHooks;
  finish: () => void;
}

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

  /* ---------- 模型列表（设置页「获取模型」） ---------- */

  /**
   * 拉取供应商的模型列表。
   *
   * 走服务端代理而不是浏览器直连：Key 不能暴露给前端，且已知供应商的
   * 默认地址写死在服务端（请求体只能覆盖为设置库里保存的手动地址）。
   * 入参是**档案草稿** —— 用户在新增弹窗里填完 Key 就能拉取，
   * 不必先保存档案。
   */
  app.post(
    '/ai/models',
    { preHandler: requireAuth, schema: { body: FetchModelsInput } },
    async (request) => ok({ models: await aiService.listModels(request.body) }),
  );

  /* ---------- 记忆管理（设置页 + AI 工具共用同一份服务） ---------- */

  app.get('/ai/memories', { preHandler: requireAuth }, () => ok(aiMemoryService.listMemories()));

  app.post(
    '/ai/memories',
    { preHandler: requireAuth, schema: { body: CreateMemoryInput } },
    (request, reply) => reply.status(201).send(ok(aiMemoryService.createMemory(request.body))),
  );

  app.delete(
    '/ai/memories/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      aiMemoryService.deleteMemory(request.params.id);
      return okEmpty();
    },
  );

  /* ---------- 流式端点共用的 SSE 外壳 ---------- */

  /**
   * 建立一个 SSE 响应。
   *
   * 抽出来是因为「打开 SSE」这件事有一串**必须成套出现**的动作：
   * 接管响应 → 写响应头 → 接中断 → 起心跳 → 收尾清理。
   * 漏掉其中任何一条都不会立刻报错，而是表现为
   * 「某类端点偶发地卡住 / 断开后服务端还在跑」——
   * 两个端点各抄一份的话，这种漏项迟早发生一次。
   *
   * @param reply Fastify 响应
   * @returns SSE 流句柄
   */
  function openSseStream(reply: FastifyReply): SseStream {
    // 接管响应：后续由我们自己写 SSE，Fastify 不再参与
    reply.hijack();

    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // no-transform：禁止中间层做压缩/缓冲，否则事件会被攒着一起发
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // 明确告知 nginx 不要缓冲（它默认会缓冲上游响应）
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

    return {
      raw,
      controller,
      hooks: {
        onMeta: (payload) => raw.write(encodeSseEvent('meta', payload)),
        onReasoning: (text) => raw.write(encodeSseEvent('reasoning', { text })),
        onDelta: (text) => raw.write(encodeSseEvent('delta', { text })),
        // 模型提议了一个写操作：推给界面渲染确认卡片。
        // **此时模型并没有执行任何东西** —— 执行要等用户点确认
        onToolCall: (payload) => raw.write(encodeSseEvent('tool_call', payload)),
        onToolResult: (payload) => raw.write(encodeSseEvent('tool_result', payload)),
        onDone: (payload) => raw.write(encodeSseEvent('done', payload)),
        onError: (payload) => raw.write(encodeSseEvent('error', payload)),
      },
      finish: () => {
        clearInterval(heartbeat);
        raw.end();
      },
    };
  }

  /**
   * 把「意外错误」写成 error 事件。
   *
   * 流式端点里抛错时响应头已经发出去了，改状态码是不可能的 ——
   * 必须保证客户端总能收到一个「有结论」的事件，否则界面会永远
   * 停在「生成中」。
   *
   * @param raw 原始响应
   * @param request 请求（用于日志）
   * @param error 错误
   */
  function writeStreamFailure(
    raw: SseStream['raw'],
    request: FastifyRequest,
    error: unknown,
  ): void {
    request.log.error({ err: error }, 'AI 流式接口异常');
    raw.write(
      encodeSseEvent('error', {
        kind: 'upstream',
        message: '请求失败，请稍后重试',
        retryable: true,
      }),
    );
  }

  /* ---------- 对话 ---------- */

  app.post(
    '/ai/chat',
    { preHandler: requireAuth, schema: { body: SendMessageInput } },
    async (request, reply) => {
      const stream = openSseStream(reply);

      try {
        await aiService.streamChat(request.body, stream.controller, stream.hooks);
      } catch (error) {
        // streamChat 内部已把可预期错误转成了 error 事件；能到这里的是意外情况
        // （比如会话不存在）
        writeStreamFailure(stream.raw, request, error);
      } finally {
        stream.finish();
      }
    },
  );

  /* ---------- 工具调用（写操作的二次确认） ---------- */

  app.get(
    '/ai/tools/invocations',
    { preHandler: requireAuth, schema: { querystring: ToolListQuery } },
    (request) => ok(aiToolService.listInvocations(request.query.sessionId)),
  );

  /**
   * 确认 / 拒绝一次写操作。
   *
   * ⚠️ 这个端点也返回 SSE —— 因为确认之后要让模型**基于执行结果继续回答**
   * （「已经帮你记下了，还需要我调整时间吗」）。用一个普通 JSON 响应
   * 就只能让界面再发一次请求，白白多一轮往返，而且中途的流式内容
   * 会与卡片状态更新错位。
   */
  app.post(
    '/ai/tools/invocations/:id/confirm',
    { preHandler: requireAuth, schema: { params: IdParam, body: ConfirmInvocationInput } },
    async (request, reply) => {
      /*
       * ⚠️ 先把状态迁移与执行做完，**之后**才接管响应。
       *
       * 顺序反过来（先 hijack 再处理）的话，状态冲突就无处安放：
       * 响应头已经以 200 发出去了，只能把「这个操作已经处理过了」
       * 塞成一个 error 事件 —— 而客户端本来应该得到的是一个 409。
       * 先处理则冲突会正常抛成 AppError，由全局错误处理器映射成 409。
       */
      const result = await aiToolService.confirmInvocation(request.params.id, request.body.approve);

      const stream = openSseStream(reply);

      try {
        // 先把决定的结果推给界面：卡片状态要立刻变，
        // 不能等模型把话说完
        stream.raw.write(
          encodeSseEvent('tool_result', {
            id: request.params.id,
            ok: result.ok,
            summary: result.summary,
            // 由服务层判断：读操作没有可撤销的东西
            undoable: result.undoable,
          }),
        );

        // 带着工具结果继续生成。拒绝时也继续 —— 让模型有机会回应
        // 「好的，那我不创建了」，而不是把对话晾在那里
        await aiService.continueChat(result.sessionId, stream.controller, stream.hooks);
      } catch (error) {
        writeStreamFailure(stream.raw, request, error);
      } finally {
        stream.finish();
      }
    },
  );

  /* ---------- 已批准读取的地址 ---------- */

  app.get(
    '/ai/web-approvals',
    { preHandler: requireAuth, schema: { querystring: ToolListQuery } },
    (request) => ok(aiToolService.listApprovedUrls(request.query.sessionId)),
  );

  /**
   * 撤销一条授权。
   *
   * 必须有这个入口：**一个只能给、不能收的授权不是授权。**
   * 用户批准过一个地址之后，要能看见它、并且随时收回它。
   */
  app.delete(
    '/ai/web-approvals/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      aiToolService.forgetUrlApproval(request.params.id);
      return okEmpty();
    },
  );

  /**
   * 撤销一次已执行的写操作。
   *
   * 这个端点**不用** SSE：撤销是用户把自己的操作收回去，
   * 不需要模型再说什么。多跑一轮生成既费钱又会让对话里多出一段
   * 「好的我撤销了」的废话。
   *
   * 副作用是对话历史里那条「已创建…」的结果仍然存在，
   * 与实体已删除的事实不符。这是有意的取舍：撤销是罕见动作，
   * 而为了它去改历史消息会让「当时模型看到了什么」变得不可追溯。
   */
  app.post(
    '/ai/tools/invocations/:id/undo',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => ok({ message: aiToolService.undoInvocation(request.params.id) }),
  );
}
