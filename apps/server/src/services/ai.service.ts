import {
  buildSystemPrompt,
  truncateMessages,
  type ChatMessage as CoreMessage,
} from '@workbench/core';
import {
  ERROR_CODES,
  SSE_EVENTS,
  type ChatMessage,
  type ChatSession,
  type SendMessageInput,
  type ChatSessionListQuery,
  type SseError,
  type ToolCall,
} from '@workbench/shared';
import { getEnv } from '../config/env';
import { AppError, errors } from '../lib/errors';
import { UpstreamError, chatCompletion } from '../lib/ai/provider';
import { ulid } from '../lib/ulid';
import * as aiRepo from '../repositories/ai.repo';
import { getSettings } from './settings.service';

/**
 * AI 助手服务：会话管理 + 流式对话编排。
 *
 * 本层负责把「上游的归一化事件」翻译成「我们自己的 SSE 事件」，
 * 并保证三件事：
 * 1. **每条消息都落库**，包括中断与出错的那条（否则历史与界面会对不上）；
 * 2. **上游的任何原文都不外泄**（错误只传我们分类出的 kind 与文案）；
 * 3. **中断后状态一致**（aborted，而不是永远停在 streaming）。
 */

/** 流式过程中落库的节流间隔：崩溃时最多丢 1 秒的内容 */
const PERSIST_INTERVAL_MS = 1000;

/** 模型总上下文上限（字符估算用）；按主流模型的 32K 取一个保守值 */
const MODEL_CONTEXT_TOKENS = 32_000;

/** 给模型回复预留的额度 */
const REPLY_RESERVE_TOKENS = 4_000;

/**
 * 进行中的生成：`assistantMessageId → AbortController`。
 *
 * 中断接口只能拿到 messageId（它不知道是哪条 HTTP 连接在生成），
 * 因此必须有个地方把两者对上。
 *
 * 放在模块级而不是请求上下文：中断请求与生成请求是**两条独立的 HTTP 连接**，
 * 它们之间没有共享的请求作用域。
 */
const activeGenerations = new Map<string, AbortController>();

/**
 * 中断一次正在进行的生成。
 *
 * @param messageId assistant 消息 id
 * @returns 是否确实找到了正在进行的生成
 */
export function abortGeneration(messageId: string): boolean {
  const controller = activeGenerations.get(messageId);
  if (!controller) return false;

  controller.abort();
  return true;
}

/** SSE 事件的钩子（由路由层接到真正的流上） */
export interface ChatHooks {
  onMeta: (payload: { userMessageId: string; assistantMessageId: string; model: string }) => void;
  onReasoning: (text: string) => void;
  onDelta: (text: string) => void;
  onDone: (payload: {
    messageId: string;
    finishReason: 'stop' | 'length' | 'tool_pending' | 'aborted';
    usage: { prompt: number; completion: number } | null;
  }) => void;
  onError: (payload: SseError) => void;
}

/**
 * 消息行 → DTO。
 *
 * @param row 消息行
 * @returns 对外的消息对象
 */
function toMessageDto(row: aiRepo.MessageRow): ChatMessage {
  let toolCalls: ToolCall[] = [];
  if (row.toolCalls) {
    try {
      // 库里存的是模型给的原始 JSON —— 解析失败时按「没有工具调用」处理，
      // 而不是让整个会话读不出来
      toolCalls = JSON.parse(row.toolCalls) as ToolCall[];
    } catch {
      toolCalls = [];
    }
  }

  return {
    id: row.id,
    sessionId: row.sessionId,
    role:
      row.role === 'system' ||
      row.role === 'user' ||
      row.role === 'assistant' ||
      row.role === 'tool'
        ? row.role
        : 'assistant',
    content: row.content,
    reasoning: row.reasoning,
    // `streaming` 是**进行态**，正常结束或中断都会改掉它。
    // 这里原样返回，由读取接口负责收抬遗留态（见 getMessages）
    status:
      row.status === 'streaming' || row.status === 'aborted' || row.status === 'error'
        ? row.status
        : 'ok',
    toolCalls,
    toolCallId: row.toolCallId,
    promptTokens: row.promptTokens,
    completionTokens: row.completionTokens,
    createdAt: row.createdAt,
  };
}

/**
 * 会话行 → DTO。
 *
 * @param row 会话行
 * @param messageCount 消息数
 * @returns 对外的会话对象
 */
function toSessionDto(row: aiRepo.SessionRow, messageCount: number): ChatSession {
  return {
    id: row.id,
    title: row.title,
    provider: row.provider,
    model: row.model,
    messageCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/* ==================== 会话管理 ==================== */

/**
 * 会话列表（游标分页）。
 *
 * 用游标而不是 offset：会话会不断被更新，「第 2 页」在翻页过程中会漂移，
 * 导致同一条会话重复出现或被跳过。
 *
 * @param query 查询参数
 * @returns 列表与下一页游标
 */
export function listSessions(query: ChatSessionListQuery): {
  list: ChatSession[];
  nextCursor: string | null;
} {
  let cursorUpdatedAt: number | undefined;
  if (query.cursor) {
    cursorUpdatedAt = aiRepo.findSessionById(query.cursor)?.updatedAt;
    // 游标指向的会话已被删除时，退回第一页而不是报错 ——
    // 用户的心智是「翻页」，不是「游标失效」
    if (cursorUpdatedAt === undefined) cursorUpdatedAt = undefined;
  }

  const rows = aiRepo.listSessions({ q: query.q, cursorUpdatedAt, limit: query.limit });
  const counts = aiRepo.messageCounts(rows.map((row) => row.id));

  return {
    list: rows.map((row) => toSessionDto(row, counts.get(row.id) ?? 0)),
    // 只有恰好取满一页时才可能还有下一页
    nextCursor: rows.length === query.limit ? (rows.at(-1)?.id ?? null) : null,
  };
}

/**
 * 新建会话。
 *
 * @param title 标题（可空，等首轮对话后由首条消息生成）
 * @returns 新建的会话
 */
export function createSession(title?: string): ChatSession {
  const env = getEnv();
  const now = Date.now();

  const row: aiRepo.SessionInsert = {
    id: ulid(now),
    title: title?.trim() || '新对话',
    // 快照当前的提供商与模型：之后换模型，历史仍能说清「这句是哪个模型答的」
    provider: env.AI_PROVIDER,
    model: env.AI_MODEL,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  aiRepo.insertSession(row);
  return toSessionDto(row as aiRepo.SessionRow, 0);
}

/**
 * 重命名会话。
 *
 * @param id 会话 id
 * @param title 新标题
 * @returns 更新后的会话
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export function renameSession(id: string, title: string): ChatSession {
  if (!aiRepo.updateSession(id, { title: title.trim(), updatedAt: Date.now() })) {
    throw errors.notFound('会话');
  }

  const row = aiRepo.findSessionById(id);
  if (!row) throw errors.notFound('会话');

  return toSessionDto(row, aiRepo.messageCounts([id]).get(id) ?? 0);
}

/**
 * 删除会话（软删，级联隐藏其消息）。
 *
 * @param id 会话 id
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export function deleteSession(id: string): void {
  if (!aiRepo.softDeleteSession(id, Date.now())) throw errors.notFound('会话');
}

/**
 * 取会话的全部消息。
 *
 * ⚠️ 读取时顺手收抬「流式遗留态」：进程被强杀会留下永远 `streaming` 的消息，
 * 界面上表现为一直转圈。既然本进程此刻不可能正在生成（生成由请求发起），
 * 那就把它们一律视为已中断。
 *
 * @param sessionId 会话 id
 * @returns 消息列表
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export function getMessages(sessionId: string): ChatMessage[] {
  if (!aiRepo.findSessionById(sessionId)) throw errors.notFound('会话');

  const rows = aiRepo.listMessages(sessionId);

  /*
   * ⚠️ 只收抬**不在进行中注册表里**的 streaming 消息。
   *
   * 一开始的写法是「所有 streaming 一律视为中断」，那会造成一个很隐蔽的破坏：
   * 用户开着两个标签页，第二个标签页刷新一下消息列表，
   * 就会把第一个标签页**正在生成**的那条消息标记成 aborted。
   *
   * 内存里的 `activeGenerations` 才是「此刻是否真在生成」的唯一权威 ——
   * 数据库里的 streaming 只是一个可能过期的快照（进程崩了就会过期）。
   */
  const stale = rows.filter((row) => row.status === 'streaming' && !activeGenerations.has(row.id));

  if (stale.length > 0) {
    for (const row of stale) aiRepo.updateMessage(row.id, { status: 'aborted' });
  }

  return rows.map((row) =>
    toMessageDto(stale.some((item) => item.id === row.id) ? { ...row, status: 'aborted' } : row),
  );
}

/**
 * 导出会话为 Markdown。
 *
 * @param sessionId 会话 id
 * @returns Markdown 文本与消息数
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export function exportSession(sessionId: string): { markdown: string; messageCount: number } {
  const session = aiRepo.findSessionById(sessionId);
  if (!session) throw errors.notFound('会话');

  const rows = aiRepo.listMessages(sessionId).filter((row) => row.role !== 'system');
  const lines: string[] = [`# ${session.title}`, ''];

  if (session.model) {
    lines.push(`> 模型：${session.model} · 导出于 ${new Date().toLocaleString('zh-CN')}`, '');
  }

  for (const row of rows) {
    const who = row.role === 'user' ? '我' : 'AI';
    lines.push(`## ${who}`, '', row.content || '（空）', '');
  }

  return { markdown: lines.join('\n'), messageCount: rows.length };
}

/* ==================== 流式对话 ==================== */

/**
 * 展开历史为上游需要的格式。
 *
 * @param rows 历史消息行
 * @returns 上游消息列表
 */
function toUpstreamMessages(
  rows: readonly aiRepo.MessageRow[],
): Array<{ role: string; content: string }> {
  return (
    rows
      // system 由我们统一构造，不采用库里可能存在的旧 system（避免提示词被历史污染）
      .filter((row) => row.role === 'user' || row.role === 'assistant')
      .map((row) => ({ role: row.role, content: row.content }))
  );
}

/**
 * 执行一次流式对话。
 *
 * @param input 入参
 * @param signal 外部中断信号（客户端断开时触发）
 * @param hooks 事件钩子
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export async function streamChat(
  input: SendMessageInput,
  controller: AbortController,
  hooks: ChatHooks,
): Promise<void> {
  const signal = controller.signal;
  const session = aiRepo.findSessionById(input.sessionId);
  if (!session) throw errors.notFound('会话');

  const now = Date.now();

  // 「重新生成」：丢掉上一条 assistant，复用已有的最后一条 user
  let history = aiRepo.listMessages(input.sessionId);
  if (input.regenerate) {
    aiRepo.deleteLastAssistant(input.sessionId);
    history = aiRepo.listMessages(input.sessionId);
    if (!history.some((row) => row.role === 'user')) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, '没有可重新生成的提问');
    }
  }

  // 写入用户消息（重新生成时不重复写入）
  let userMessageId: string;
  if (input.regenerate) {
    userMessageId = history.filter((row) => row.role === 'user').at(-1)?.id ?? '';
  } else {
    userMessageId = ulid(now);
    aiRepo.insertMessage({
      id: userMessageId,
      sessionId: input.sessionId,
      role: 'user',
      content: input.content,
      reasoning: null,
      status: 'ok',
      toolCalls: null,
      toolCallId: null,
      promptTokens: null,
      completionTokens: null,
      createdAt: now,
    });
    history = aiRepo.listMessages(input.sessionId);
  }

  // 预先创建 assistant 消息并置为 streaming：这样即使进程立刻崩溃，
  // 也能从库里看出「有一轮生成没结束」，而不是凭空消失
  const assistantId = ulid(now + 1);
  aiRepo.insertMessage({
    id: assistantId,
    sessionId: input.sessionId,
    role: 'assistant',
    content: '',
    reasoning: null,
    status: 'streaming',
    toolCalls: null,
    toolCallId: null,
    promptTokens: null,
    completionTokens: null,
    createdAt: now + 1,
  });

  const settings = getSettings();
  const env = getEnv();

  // 组装上下文：system 单独构造，历史按预算截断
  const systemPrompt = buildSystemPrompt({ webSearch: settings['ai.webSearch'] });
  const truncated = truncateMessages(toUpstreamMessages(history) as CoreMessage[], {
    budget: MODEL_CONTEXT_TOKENS - REPLY_RESERVE_TOKENS,
    systemBudget: Math.ceil(systemPrompt.length / 1.5),
  });

  const messages = [{ role: 'system', content: systemPrompt }, ...truncated.messages];

  // 注册到进行中列表：中断接口靠它找到这条生成
  activeGenerations.set(assistantId, controller);

  hooks.onMeta({ userMessageId, assistantMessageId: assistantId, model: env.AI_MODEL });

  let content = '';
  let reasoning = '';
  let usage: { prompt: number; completion: number } | null = null;
  let finishReason: 'stop' | 'length' | 'tool_pending' | 'aborted' = 'stop';
  let lastPersistAt = Date.now();
  /** 上游是否已正常收尾（决定出错时该记 error 还是 aborted） */
  let upstreamFinished = false;

  /**
   * 节流落库：崩溃时最多丢 1 秒内容。
   *
   * @param force 是否强制写入（结束时用）
   */
  const persist = (force = false): void => {
    const nowMs = Date.now();
    if (!force && nowMs - lastPersistAt < PERSIST_INTERVAL_MS) return;

    lastPersistAt = nowMs;
    aiRepo.updateMessage(assistantId, {
      content,
      reasoning: reasoning || null,
      ...(usage ? { promptTokens: usage.prompt, completionTokens: usage.completion } : {}),
    });
  };

  try {
    for await (const event of chatCompletion({
      messages,
      temperature: settings['ai.temperature'],
      stream: settings['ai.stream'],
      signal,
    })) {
      switch (event.type) {
        case 'text':
          content += event.text;
          hooks.onDelta(event.text);
          persist();
          break;

        case 'reasoning':
          reasoning += event.text;
          hooks.onReasoning(event.text);
          break;

        case 'usage':
          usage = { prompt: event.prompt, completion: event.completion };
          break;

        case 'tool_call':
          // 本轮尚未接入工具注册表（模型也不会被授予任何工具），
          // 收到调用说明协议异常，记一条日志即可，**绝不执行**
          console.warn('[ai] 收到未预期的工具调用，已忽略', { name: event.name });
          break;

        case 'finish':
          upstreamFinished = true;
          finishReason =
            event.reason === 'length'
              ? 'length'
              : event.reason === 'tool_pending'
                ? 'tool_pending'
                : 'stop';
          break;
      }
    }

    /*
     * 竞态：用户可能在**最后一个分片之后、循环退出之前**点了停止。
     * 此时 for-await 会正常结束，但用户的意图是中断 —— 以 signal 为准，
     * 否则界面会显示「生成完成」，而用户明明刚点了停止。
     */
    if (signal.aborted) {
      persist(true);
      aiRepo.updateMessage(assistantId, { status: 'aborted' });
      aiRepo.updateSession(session.id, { updatedAt: Date.now() });
      hooks.onDone({ messageId: assistantId, finishReason: 'aborted', usage });
      return;
    }

    persist(true);
    aiRepo.updateMessage(assistantId, {
      status: 'ok',
      ...(usage ? { promptTokens: usage.prompt, completionTokens: usage.completion } : {}),
    });

    // 首轮对话后用提问生成标题（只做一次，之后由用户自己命名）
    if (session.title === '新对话') {
      const firstUser = history.find((row) => row.role === 'user');
      if (firstUser) {
        aiRepo.updateSession(session.id, {
          title: firstUser.content.slice(0, 30),
          updatedAt: Date.now(),
        });
      }
    } else {
      aiRepo.updateSession(session.id, { updatedAt: Date.now() });
    }

    hooks.onDone({ messageId: assistantId, finishReason, usage });
  } catch (error) {
    // ---- 失败路径：状态必须落到一个「有结论」的值上 ----
    //
    // 中断（用户点了停止 / 客户端断开）与出错要区分开：
    // 前者是预期行为，后者才需要提示。混成一类会让「我点了停止」
    // 表现为「出错了」，用户会以为功能坏了。
    const aborted = signal.aborted || (error instanceof Error && error.name === 'AbortError');

    persist(true);

    if (aborted) {
      aiRepo.updateMessage(assistantId, { status: 'aborted' });
      hooks.onDone({ messageId: assistantId, finishReason: 'aborted', usage });
      return;
    }

    const normalized =
      error instanceof UpstreamError
        ? { kind: error.kind, message: error.message, retryable: error.retryable }
        : {
            kind: 'upstream' as const,
            // 兜底文案：**绝不外泄原始错误**（可能含请求详情）
            message: 'AI 服务暂时不可用',
            retryable: true,
          };

    aiRepo.updateMessage(assistantId, { status: 'error' });
    aiRepo.updateSession(session.id, { updatedAt: Date.now() });

    // 服务端日志留全量（脱敏后），用户侧只给分类与文案
    console.error('[ai] 生成失败', { kind: normalized.kind, upstreamFinished, err: error });

    hooks.onError(normalized);
  } finally {
    // 无论成功、中断还是出错都要摘掉，否则这个 Map 会一直长
    activeGenerations.delete(assistantId);
  }
}

/** 导出的事件名常量（路由层据此写 SSE，避免手写字符串写错） */
export const AI_SSE = SSE_EVENTS;
