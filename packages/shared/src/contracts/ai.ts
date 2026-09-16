import { z } from 'zod';

/**
 * AI 助手契约。
 *
 * 表结构见 docs/数据库设计.md §2.8，接口见 docs/API接口清单.md §3.13，
 * 流式协议见同文档 §4；安全设计见 docs/AI模块威胁模型.md。
 *
 * ⚠️ 本模块的核心前提：**模型输出是不可信输入**。
 * 与它相关的一切（工具参数、Markdown 正文、事件名）都要按外部输入对待。
 */

/** 对话角色 */
export const CHAT_ROLES = ['system', 'user', 'assistant', 'tool'] as const;
export const ChatRole = z.enum(CHAT_ROLES);
export type ChatRole = z.infer<typeof ChatRole>;

/** 消息状态 */
export const MESSAGE_STATUSES = ['ok', 'streaming', 'aborted', 'error'] as const;
export const MessageStatus = z.enum(MESSAGE_STATUSES);
export type MessageStatus = z.infer<typeof MessageStatus>;

/** 工具调用（存在消息上的 JSON） */
export const ToolCall = z.object({
  id: z.string(),
  name: z.string(),
  /** 模型给的参数。**未经校验**，展示与执行前都必须过 Zod */
  arguments: z.record(z.string(), z.unknown()),
});
export type ToolCall = z.infer<typeof ToolCall>;

/** 一条消息 */
export const ChatMessage = z.object({
  id: z.string(),
  sessionId: z.string(),
  role: ChatRole,
  content: z.string(),
  /** 推理型模型的思考过程（可选展示） */
  reasoning: z.string().nullable(),
  status: MessageStatus,
  /** 模型请求的工具调用 */
  toolCalls: z.array(ToolCall),
  /** `role='tool'` 时对应的调用 id */
  toolCallId: z.string().nullable(),
  promptTokens: z.number().int().nullable(),
  completionTokens: z.number().int().nullable(),
  createdAt: z.number().int(),
});
export type ChatMessage = z.infer<typeof ChatMessage>;

/** 一个会话 */
export const ChatSession = z.object({
  id: z.string(),
  title: z.string(),
  /** 创建时的提供商/模型快照（换模型后历史仍能说清是哪个模型答的） */
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** 消息条数（列表展示用） */
  messageCount: z.number().int().nonnegative(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type ChatSession = z.infer<typeof ChatSession>;

/** 会话列表查询 */
export const ChatSessionListQuery = z.object({
  q: z.string().trim().max(200).optional(),
  /** 游标分页：传上一页最后一条的 id */
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type ChatSessionListQuery = z.infer<typeof ChatSessionListQuery>;

/** 创建会话 */
export const CreateChatSessionInput = z.object({
  title: z.string().trim().max(100).optional(),
});
export type CreateChatSessionInput = z.infer<typeof CreateChatSessionInput>;

/** 更新会话（重命名） */
export const UpdateChatSessionInput = z.object({
  title: z.string().trim().min(1).max(100),
});
export type UpdateChatSessionInput = z.infer<typeof UpdateChatSessionInput>;

/**
 * 发送消息。
 *
 * `content` 的长度上限与业务接口同级：**不给 AI 接口开后门** ——
 * 一个 10 MB 的提问既烧钱又不会得到更好的回答。
 */
export const SendMessageInput = z.object({
  sessionId: z.string().max(64),
  content: z.string().trim().min(1).max(8000),
  /** 重新生成：丢弃最后一条 assistant 消息后重发 */
  regenerate: z.boolean().optional(),
});
export type SendMessageInput = z.infer<typeof SendMessageInput>;

/** 中断生成 */
export const AbortInput = z.object({
  messageId: z.string().max(64),
});
export type AbortInput = z.infer<typeof AbortInput>;

/* ==================== SSE 事件负载 ==================== */

/**
 * 事件名（服务端写死，前端按此分发）。
 *
 * 事件名与负载结构放在共享契约里，是为了让「服务端发什么」与
 * 「前端收什么」用同一份定义 —— 两边各自写字符串常量的话，
 * 改名时必然会漏掉一处，症状是「某类事件静默不生效」。
 */
export const SSE_EVENTS = ['meta', 'reasoning', 'delta', 'tool_call', 'done', 'error'] as const;
export type SseEventName = (typeof SSE_EVENTS)[number];

/** `meta`：流开始，回传两个消息 id */
export const SseMeta = z.object({
  userMessageId: z.string(),
  assistantMessageId: z.string(),
  model: z.string(),
});

/** `reasoning`：推理过程增量 */
export const SseReasoning = z.object({ text: z.string() });

/** `delta`：正文增量 */
export const SseDelta = z.object({ text: z.string() });

/** `tool_call`：模型请求调用工具（**写操作需用户确认**） */
export const SseToolCall = z.object({
  invocationId: z.string(),
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  /** 是否需要用户确认（写操作一律 true） */
  requiresConfirm: z.boolean(),
});

/** `done`：流正常结束 */
export const SseDone = z.object({
  messageId: z.string(),
  finishReason: z.enum(['stop', 'length', 'tool_pending', 'aborted']),
  usage: z.object({ prompt: z.number().int(), completion: z.number().int() }).nullable(),
});

/** 上游/服务端错误的分类（决定界面给什么引导） */
export const AI_ERROR_CODES = [
  /** 未配置 Key → 引导去设置 */
  'not_configured',
  /** 上游报错 → 保留已生成内容 + 重新生成 */
  'upstream',
  /** 上游超时 */
  'timeout',
  /** 触发限流 */
  'rate_limited',
  /** 请求本身有问题 */
  'bad_request',
] as const;
export type AiErrorKind = (typeof AI_ERROR_CODES)[number];

/**
 * `error`：流中出错。
 *
 * ⚠️ **只带我们自己分类出来的 `kind` 与文案，绝不带上游的原始响应体** ——
 * 上游 401 的响应体里常回显收到的 Key 或请求详情（见威胁模型 §1）。
 */
export const SseError = z.object({
  kind: z.enum(AI_ERROR_CODES),
  message: z.string(),
  /** 是否值得让用户点「重新生成」 */
  retryable: z.boolean(),
});
export type SseError = z.infer<typeof SseError>;

/* ==================== 工具调用留痕 ==================== */

/** 工具调用状态 */
export const TOOL_STATUSES = ['pending', 'confirmed', 'rejected', 'executed', 'failed'] as const;
export const ToolStatus = z.enum(TOOL_STATUSES);
export type ToolStatus = z.infer<typeof ToolStatus>;

/** 一条工具调用记录（支撑二次确认与撤销） */
export const ToolInvocation = z.object({
  id: z.string(),
  messageId: z.string(),
  toolName: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  status: ToolStatus,
  /** 执行结果或失败原因 */
  result: z.unknown().nullable(),
  /** 撤销所需数据（如创建的实体 id） */
  undoPayload: z.unknown().nullable(),
  createdAt: z.number().int(),
  resolvedAt: z.number().int().nullable(),
});
export type ToolInvocation = z.infer<typeof ToolInvocation>;

/** 确认 / 拒绝一次写操作 */
export const ConfirmInvocationInput = z.object({
  approve: z.boolean(),
});
export type ConfirmInvocationInput = z.infer<typeof ConfirmInvocationInput>;

/** 导出对话 */
export const ExportSessionResult = z.object({
  markdown: z.string(),
  messageCount: z.number().int().nonnegative(),
});
export type ExportSessionResult = z.infer<typeof ExportSessionResult>;
