import {
  buildSystemPrompt,
  trimToolBlocks,
  truncateMessages,
  type ChatMessage as CoreMessage,
} from '@workbench/core';
import {
  ERROR_CODES,
  SSE_EVENTS,
  type AiErrorKind,
  type ChatMessage,
  type ErrorCode,
  type ChatSession,
  type FetchModelsInput,
  type SendMessageInput,
  type ChatSessionListQuery,
  type Settings,
  type SseError,
  type ToolCall,
} from '@workbench/shared';
import { getEnv } from '../config/env';
import { AppError, errors } from '../lib/errors';
import {
  UpstreamError,
  chatCompletion,
  fetchModels,
  type ProviderConfig,
} from '../lib/ai/provider';
import { availableTools, findTool, toolDefinitions } from '../lib/ai/tools';
import { ulid } from '../lib/ulid';
import * as aiRepo from '../repositories/ai.repo';
import {
  MAX_TOOL_CALLS_PER_ROUND,
  MAX_TOOL_ROUNDS,
  proposeToolCall,
  recordToolResult,
  resolveDanglingToolCalls,
  type ToolCallEvent,
} from './ai-tool.service';
import * as aiMemoryService from './ai-memory.service';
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
 * 解析当前生效的供应商配置。
 *
 * 优先用设置里「正在使用」的档案（界面可配 Key / 地址 / 模型）；
 * 档案不存在、Key 为空时回落 `.env` —— 老用户升级后无感，
 * 桌面端（没有可编辑的 .env）则必须走档案。
 *
 * @param settings 当前设置
 * @returns 实际生效的供应商配置
 */
function resolveAiConfig(settings: Settings): ProviderConfig {
  const activeId = settings['ai.activeProfileId'];
  const profile = settings['ai.profiles'].find((item) => item.id === activeId);

  if (profile && profile.apiKey.trim() !== '') {
    return {
      provider: profile.provider,
      baseUrl: profile.baseUrl,
      apiKey: profile.apiKey,
      model: profile.model,
    };
  }

  const env = getEnv();
  return {
    provider: env.AI_PROVIDER,
    baseUrl: env.AI_BASE_URL,
    apiKey: env.AI_API_KEY,
    model: env.AI_MODEL,
  };
}

/** UpstreamError 分类 → 业务错误码（JSON 接口用；SSE 走各自的事件通道） */
const UPSTREAM_ERROR_CODES: Record<AiErrorKind, ErrorCode> = {
  not_configured: ERROR_CODES.AI_NOT_CONFIGURED,
  rate_limited: ERROR_CODES.AI_RATE_LIMITED,
  upstream: ERROR_CODES.AI_UPSTREAM_ERROR,
  timeout: ERROR_CODES.AI_UPSTREAM_ERROR,
  bad_request: ERROR_CODES.AI_UPSTREAM_ERROR,
};

/**
 * 拉取供应商的模型列表（设置页「获取模型」）。
 *
 * 入参是**档案草稿**（可能还没保存），因此不走 resolveAiConfig，
 * 直接用请求里带的 provider / baseUrl / apiKey 组装配置。
 *
 * @param input 档案草稿（provider / baseUrl / apiKey）
 * @returns 模型 id 列表（去重、升序）
 * @throws AppError Key 未填 / 上游失败（文案来自我们自己的映射，不含上游原文）
 */
export async function listModels(input: FetchModelsInput): Promise<string[]> {
  const apiKey = input.apiKey.trim();
  if (!apiKey) throw new AppError(ERROR_CODES.AI_NOT_CONFIGURED, '请先填写 API Key');

  try {
    // fetchModels 不用模型名，model 传空占位
    return await fetchModels({
      provider: input.provider,
      baseUrl: input.baseUrl,
      apiKey,
      model: '',
    });
  } catch (error) {
    // UpstreamError 是我们自己的归一化错误，翻译成业务错误码即可；
    // 其余异常原样上抛，由全局错误处理器兜底
    if (error instanceof UpstreamError) {
      throw new AppError(UPSTREAM_ERROR_CODES[error.kind], error.message);
    }
    throw error;
  }
}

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
  /** 工具卡片：写操作在提议时推，只读操作在开始时推 */
  onToolCall: (payload: ToolCallEvent) => void;
  /** 只读工具执行结束（把卡片从「进行中」改成结论） */
  onToolResult: (payload: {
    id: string;
    ok: boolean;
    summary: string;
    undoable: boolean;
    /** 是否直接用了缓存：只有执行之后才知道，因此挂在这里 */
    cached?: boolean;
  }) => void;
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
  const now = Date.now();
  // 快照当前生效的提供商与模型：之后换模型，历史仍能说清「这句是哪个模型答的」
  const aiConfig = resolveAiConfig(getSettings());

  const row: aiRepo.SessionInsert = {
    id: ulid(now),
    title: title?.trim() || '新对话',
    provider: aiConfig.provider,
    model: aiConfig.model,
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

/* ==================== 上游消息组装 ==================== */

/**
 * 上游协议里的工具调用。
 *
 * ⚠️ 与共享契约里的 `ToolCall` **不是**同一个东西，不能混用：
 *
 * | | 共享契约 `ToolCall` | 这里的线上格式 |
 * | --- | --- | --- |
 * | 结构 | 平铺 `{id, name, arguments}` | 嵌套 `{id, type, function:{name, arguments}}` |
 * | `arguments` | **已解析的对象** | **JSON 字符串** |
 *
 * 契约那份是给界面与数据库用的（方便直接渲染字段）；线上这份是协议要求的
 * （`arguments` 必须是字符串，否则上游按「不是合法函数调用」处理）。
 */
interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** 发给上游的消息 */
interface WireMessage {
  role: string;
  content: string;
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

/**
 * 解析库里存的 tool_calls。
 *
 * 库里存的是 `{ id, name, arguments }[]`，其中 `arguments` 是**模型给的原始
 * JSON 字符串**（原样保存，不做解析）。原样保存的理由：重建线上请求时
 * 要原封不动地发回去，任何「解析再序列化」都可能改变内容
 * （比如数字精度、键顺序），而模型看到自己的调用被改写会更容易跑偏。
 *
 * @param raw 库里的 JSON 字符串
 * @returns 调用列表；解析失败返回空数组
 */
function parseToolCalls(
  raw: string | null,
): Array<{ id: string; name: string; arguments: string }> {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Array<{ id?: unknown; name?: unknown; arguments?: unknown }>;
    if (!Array.isArray(parsed)) return [];

    // 逐项校验形状：一条坏记录不该让**整个会话**再也发不出去
    return parsed.flatMap((item) =>
      typeof item?.id === 'string' && typeof item.name === 'string'
        ? [{ id: item.id, name: item.name, arguments: String(item.arguments ?? '{}') }]
        : [],
    );
  } catch {
    return [];
  }
}

/**
 * 展开历史为「上下文消息」（用 core 的类型，逻辑处理用）。
 *
 * ## 为什么要把 assistant 的正文「推迟」
 *
 * 上游协议要求：带 `tool_calls` 的 assistant 消息，其后必须紧跟这些调用的结果。
 * 而我们的库里，一条 assistant 行的正文**同时包含**工具调用前的铺垫与
 * 拿到结果后的结论（整轮生成落在同一行）。
 *
 * 若原样发出去，模型看到的顺序是「我先说了结论，然后才拿到工具结果」——
 * 与真实发生的顺序相反。所以这里发一条**空的** assistant（只带 tool_calls），
 * 把正文推迟到工具结果之后，还原真实顺序。
 *
 * @param rows 历史消息行
 * @returns 上下文消息（camelCase）
 */
function toContextMessages(rows: readonly aiRepo.MessageRow[]): CoreMessage[] {
  const result: CoreMessage[] = [];
  /** 待推迟的 assistant 正文 */
  let deferred: string | null = null;

  const flush = (): void => {
    if (deferred !== null) {
      result.push({ role: 'assistant', content: deferred });
      deferred = null;
    }
  };

  for (const row of rows) {
    // system 由我们统一构造，不采用库里可能存在的旧 system（避免被历史污染）
    if (row.role === 'system') continue;

    if (row.role === 'tool') {
      // 没有 call id 的 tool 消息是脏数据：发出去上游必然报错，
      // 而它本身也不带任何有效信息
      if (!row.toolCallId) continue;
      result.push({ role: 'tool', content: row.content, toolCallId: row.toolCallId });
      continue;
    }

    // 走到这里说明工具块结束了，可以放行被推迟的正文
    flush();

    if (row.role === 'assistant') {
      const calls = parseToolCalls(row.toolCalls);
      if (calls.length > 0) {
        result.push({ role: 'assistant', content: '', toolCalls: calls });
        deferred = row.content || null;
        continue;
      }
      result.push({ role: 'assistant', content: row.content });
      continue;
    }

    if (row.role === 'user') result.push({ role: 'user', content: row.content });
  }

  flush();
  return result;
}

/**
 * 上下文消息 → 线上格式。
 *
 * 只在这一步做两种转换：工具调用改嵌套结构、`arguments` 用字符串。
 * 把它们集中在一处，是因为这两处差异一旦漏掉，症状是
 * 「模型行为莫名其妙」（它收到的调用与自己发出的不一样），而不是一个报错。
 *
 * @param messages 上下文消息
 * @returns 可直接发给上游的消息
 */
function toWireMessages(messages: readonly CoreMessage[]): WireMessage[] {
  return messages.map((message) => {
    if (message.role === 'assistant' && message.toolCalls && message.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    }

    if (message.role === 'tool') {
      return {
        role: 'tool',
        content: message.content,
        tool_call_id: message.toolCallId ?? '',
      };
    }

    return { role: message.role, content: message.content };
  });
}

/* ==================== 生成 ==================== */

/**
 * 跑完一次生成的**全部**模型轮次。
 *
 * 之所以是个循环：读工具由服务端直接执行，结果要回灌给模型让它继续回答 ——
 * 「帮我找一下关于 X 的笔记」这类请求需要两轮才能给出答案。
 *
 * 写工具则相反：本轮立刻结束，等用户在界面上确认（见 ai-tool.service.ts）。
 *
 * @param params 入参
 */
async function runGeneration(params: {
  sessionId: string;
  assistantId: string;
  history: readonly aiRepo.MessageRow[];
  controller: AbortController;
  hooks: ChatHooks;
}): Promise<void> {
  const { sessionId, assistantId, controller, hooks } = params;
  const signal = controller.signal;
  const settings = getSettings();
  /** 本次生成实际使用的供应商配置（档案优先，回落 .env） */
  const aiConfig = resolveAiConfig(settings);

  /** 联网读取开关：工具下发、工具查找、提示词三处都要用它 */
  const webSearch = settings['ai.webSearch'] === true;

  /*
   * ⚠️ 必须把工具清单传进提示词。
   *
   * `buildSystemPrompt` 里有一段「你可以使用的工具」，其中包含一条对模型
   * 行为影响很大的说明：**写操作不会立即生效，因此不必反复征询「我可以吗」**。
   * 不传 `tools` 的话整段都不生成 —— 模型不知道自己有哪些工具，
   * 也不知道写操作要等确认，于是会在该直接给方案的时候先反问一轮。
   * 这是一个「功能看起来正常、体验明显更差」的静默缺陷。
   */
  const systemPrompt = buildSystemPrompt({
    webSearch,
    tools: availableTools({ webSearch }).map((tool) => tool.name),
    // 用户记忆全量注入：让模型带着长期上下文回答（见 prompt.ts 的说明）
    memories: aiMemoryService.listMemories(),
  });

  const truncated = truncateMessages(toContextMessages(params.history), {
    budget: MODEL_CONTEXT_TOKENS - REPLY_RESERVE_TOKENS,
    systemBudget: Math.ceil(systemPrompt.length / 1.5),
  });

  /*
   * ⚠️ 截断之后必须再修一次工具块边界。
   *
   * `truncateMessages` 从尾部累积，可能恰好停在工具块中间，留下
   * 「调用结果不全的 assistant」或「孤儿 tool 消息」。
   * 上游遇到这两种形状会直接 400，而报出的文案是
   * 「tool_calls must be followed by tool messages」——
   * 与真正的原因（上下文超长）毫不相干。
   */
  const context: CoreMessage[] = [
    { role: 'system', content: systemPrompt },
    ...trimToolBlocks(truncated.messages),
  ];

  activeGenerations.set(assistantId, controller);

  let content = '';
  let reasoning = '';
  let usage: { prompt: number; completion: number } | null = null;
  let finishReason: 'stop' | 'length' | 'tool_pending' | 'aborted' = 'stop';
  let lastPersistAt = Date.now();
  /** 上游是否已正常收尾（决定出错时该记 error 还是 aborted） */
  let upstreamFinished = false;
  /** 累积的全部工具调用（写进 assistant 行，供后续重建上下文） */
  const allCalls: Array<{ id: string; name: string; arguments: string }> = [];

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
      ...(allCalls.length > 0 ? { toolCalls: JSON.stringify(allCalls) } : {}),
      ...(usage ? { promptTokens: usage.prompt, completionTokens: usage.completion } : {}),
    });
  };

  try {
    /** 供下一轮使用的额外上下文（上一轮的 assistant 与其工具结果） */
    let roundExtra: CoreMessage[] = [];
    let round = 0;
    let roundsExhausted = false;

    for (;;) {
      round += 1;

      /** 本轮生成的正文（要随本轮 assistant 一起进下一轮上下文） */
      let roundText = '';
      /** 本轮的工具调用 */
      const roundCalls: Array<{ id: string; name: string; arguments: string }> = [];
      /** 本轮的工具结果 */
      const roundResults: CoreMessage[] = [];
      /** 本轮是否提议了写操作（需等用户确认 → 本轮立即结束） */
      let writeProposed = false;

      for await (const event of chatCompletion({
        messages: toWireMessages([...context, ...roundExtra]),
        temperature: settings['ai.temperature'],
        stream: settings['ai.stream'],
        // 工具定义每次都带上：模型需要知道它这一轮还能用什么。
        // 关闭联网时 fetch_url 根本不会被下发
        tools: toolDefinitions({ webSearch }),
        // 生效的供应商配置（界面档案优先，回落 .env）：
        // 不传下去的话设置里的 Key 与模型就是「存了但没用」
        config: aiConfig,
        signal,
      })) {
        switch (event.type) {
          case 'text':
            content += event.text;
            roundText += event.text;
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

          case 'tool_call': {
            /** 无论走哪条分支都要记下来 —— 历史里的调用与结果必须能对上 */
            const record = (id: string): void => {
              const call = { id, name: event.name, arguments: event.arguments };
              allCalls.push(call);
              roundCalls.push(call);
            };

            // 单轮调用数上限：模型偶尔会一口气返回几十个调用，
            // 全执行既慢又可能触到「一次改太多」
            if (roundCalls.length >= MAX_TOOL_CALLS_PER_ROUND) {
              record(event.id);
              const text = `一次最多处理 ${MAX_TOOL_CALLS_PER_ROUND} 个工具调用，这个被忽略了。请分几次处理。`;
              // 落库与进上下文必须同时做：只进上下文的话，
              // 下一轮重建历史时这条调用没有结果 —— 上游直接 400
              recordToolResult(sessionId, event.id, text);
              roundResults.push({ role: 'tool', toolCallId: event.id, content: text });
              break;
            }

            // 门控在查找处生效：未开启的工具即使被模型猜中名字也拿不到
            const tool = findTool(event.name, { webSearch });
            if (!tool) {
              // 模型编了一个不存在的工具名。也必须回一条 tool 消息 ——
              // 少一条就让整个历史形状非法
              record(event.id);
              const text = `不存在名为 ${event.name} 的工具。请只使用系统提示里列出的工具。`;
              recordToolResult(sessionId, event.id, text);
              roundResults.push({ role: 'tool', toolCallId: event.id, content: text });
              break;
            }

            const proposal = await proposeToolCall(
              tool,
              { id: event.id, name: event.name, arguments: event.arguments },
              assistantId,
              sessionId,
              {
                // 读工具：开始与结束各推一张卡片状态，用户据此看见
                // 「正在读取 → 已读取《标题》（域名）」
                onReadStart: (card) => hooks.onToolCall(card),
                onReadDone: (cardId, ok, summary, cached) =>
                  hooks.onToolResult({ id: cardId, ok, summary, undoable: false, cached }),
              },
            );

            /*
             * ⚠️ 用 proposal 回传的 id，而不是模型给的 id。
             *
             * 写操作的确认是**异步**的（用户可能很晚才点），届时我们只有
             * invocationId。若这里沿用模型的 id，确认流程就拼不出与历史
             * 匹配的 tool_call_id，症状是「确认之后整段对话再也发不出消息」。
             */
            allCalls.push({
              id: proposal.toolCallId,
              name: event.name,
              arguments: event.arguments,
            });
            roundCalls.push({
              id: proposal.toolCallId,
              name: event.name,
              arguments: event.arguments,
            });

            if (proposal.requiresConfirm) {
              // 写操作：把卡片推给用户，然后**结束本轮**等确认
              writeProposed = true;
              if (proposal.event) hooks.onToolCall(proposal.event);
            } else {
              // 读工具的结果要回灌给模型继续生成。卡片已经由
              // onReadStart / onReadDone 推过了，这里不再重复
              roundResults.push({
                role: 'tool',
                toolCallId: proposal.toolCallId,
                content: proposal.content ?? '',
              });
            }
            break;
          }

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

      /* ---------- 本轮的走向 ---------- */

      // 写操作等用户确认：本轮到此为止（读工具的结果已经落库，
      // 用户确认后它们会一起进下一轮的上下文）
      if (writeProposed) {
        finishReason = 'tool_pending';
        break;
      }

      // 没有工具结果 → 模型这一轮就是最终回答
      if (roundResults.length === 0) break;

      // 有工具结果 → 带着结果再跑一轮，让模型基于结果回答
      roundExtra = [
        ...roundExtra,
        { role: 'assistant', content: roundText, toolCalls: roundCalls },
        ...roundResults,
      ];

      if (round >= MAX_TOOL_ROUNDS) {
        roundsExhausted = true;
        finishReason = 'length';
        break;
      }
    }

    if (roundsExhausted) {
      // 如实告诉用户为什么停下来了。静默结束会让人以为模型「答完了」
      const note = `\n\n（本轮工具调用已达 ${MAX_TOOL_ROUNDS} 轮上限，先停在这里。需要继续的话再回复一次。）`;
      content += note;
      hooks.onDelta(note);
    }

    /*
     * 竞态：用户可能在**最后一个分片之后、循环退出之前**点了停止。
     * 此时 for-await 会正常结束，但用户的意图是中断 —— 以 signal 为准，
     * 否则界面会显示「生成完成」，而用户明明刚点了停止。
     */
    if (signal.aborted) {
      persist(true);
      aiRepo.updateMessage(assistantId, { status: 'aborted' });
      aiRepo.updateSession(sessionId, { updatedAt: Date.now() });
      hooks.onDone({ messageId: assistantId, finishReason: 'aborted', usage });
      return;
    }

    persist(true);
    aiRepo.updateMessage(assistantId, { status: 'ok' });

    aiRepo.updateSession(sessionId, { updatedAt: Date.now() });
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
    aiRepo.updateSession(sessionId, { updatedAt: Date.now() });

    // 服务端日志留全量（脱敏后），用户侧只给分类与文案
    console.error('[ai] 生成失败', { kind: normalized.kind, upstreamFinished, err: error });

    hooks.onError(normalized);
  } finally {
    // 无论成功、中断还是出错都要摘掉，否则这个 Map 会一直长
    activeGenerations.delete(assistantId);
  }
}

/**
 * 首轮对话后用提问生成标题（只做一次，之后由用户自己命名）。
 *
 * @param session 会话行
 * @param sessionId 会话 id
 */
function maybeTitleSession(session: aiRepo.SessionRow, sessionId: string): void {
  if (session.title !== '新对话') return;

  const firstUser = aiRepo.listMessages(sessionId).find((row) => row.role === 'user');
  if (firstUser) {
    aiRepo.updateSession(sessionId, {
      title: firstUser.content.slice(0, 30),
      updatedAt: Date.now(),
    });
  }
}

/**
 * 执行一次流式对话（用户发了一条新消息）。
 *
 * @param input 入参
 * @param controller 中断控制器
 * @param hooks 事件钩子
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export async function streamChat(
  input: SendMessageInput,
  controller: AbortController,
  hooks: ChatHooks,
): Promise<void> {
  const session = aiRepo.findSessionById(input.sessionId);
  if (!session) throw errors.notFound('会话');

  const now = Date.now();

  /*
   * 先把「提了但从未被处理」的工具调用作废掉。
   *
   * 用户完全可能忽略一个确认框、直接发下一条消息。那样历史里就留下
   * `assistant(tool_calls)` 紧跟 `user` 的形状 —— 上游直接 400，
   * 而用户看到的是「AI 服务暂时不可用」，真实原因是他两天前没点那个确认。
   * 详见 ai-tool.service.ts 里 resolveDanglingToolCalls 的说明。
   */
  resolveDanglingToolCalls(input.sessionId);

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

  hooks.onMeta({
    userMessageId,
    assistantMessageId: assistantId,
    model: resolveAiConfig(getSettings()).model,
  });

  await runGeneration({
    sessionId: input.sessionId,
    assistantId,
    history,
    controller,
    hooks,
  });

  maybeTitleSession(session, input.sessionId);
}

/**
 * 继续一次对话（**不新增用户消息**）。
 *
 * 用在「用户确认了一个写操作之后」：工具结果已经进库，
 * 接下来该让模型基于这个结果继续回答。
 *
 * ⚠️ 为什么必须单独一条路径，而不是复用 `streamChat`：
 * 继续时**不能再插入一条用户消息**。插了的话模型的视角就变成
 * 「用户又说了一句」——它会去回应一句它自己编出来的话，
 * 而且这会永久污染对话历史。
 *
 * @param sessionId 会话 id
 * @param controller 中断控制器
 * @param hooks 事件钩子
 * @throws AppError(NOT_FOUND) 会话不存在
 */
export async function continueChat(
  sessionId: string,
  controller: AbortController,
  hooks: ChatHooks,
): Promise<void> {
  const session = aiRepo.findSessionById(sessionId);
  if (!session) throw errors.notFound('会话');

  resolveDanglingToolCalls(sessionId);

  const history = aiRepo.listMessages(sessionId);
  const lastUser = [...history].reverse().find((row) => row.role === 'user');
  if (!lastUser) throw new AppError(ERROR_CODES.VALIDATION_FAILED, '会话里还没有提问');

  const now = Date.now();
  const assistantId = ulid(now + 1);

  aiRepo.insertMessage({
    id: assistantId,
    sessionId,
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

  hooks.onMeta({
    userMessageId: lastUser.id,
    assistantMessageId: assistantId,
    model: resolveAiConfig(getSettings()).model,
  });

  await runGeneration({ sessionId, assistantId, history, controller, hooks });
}

/** 导出的事件名常量（路由层据此写 SSE，避免手写字符串写错） */
export const AI_SSE = SSE_EVENTS;
