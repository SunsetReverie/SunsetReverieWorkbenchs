import { z } from 'zod';
import { AI_PROVIDER_KEYS } from './settings';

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

/**
 * 拉取上游模型列表（设置页「获取模型」用，走服务端代理）。
 *
 * ⚠️ 地址不能由请求体随意指定：已知供应商的默认地址写死在服务端，
 * `baseUrl` 只用于 custom 或用户显式覆盖默认地址的场景 ——
 * 否则服务端带着 API Key 去请求任意地址就是 SSRF。
 */
export const FetchModelsInput = z.object({
  /** 提供商 */
  provider: z.enum(AI_PROVIDER_KEYS),
  /** 接口地址：留空用该供应商默认地址 */
  baseUrl: z.string().max(500).default(''),
  /** API Key（支持未保存的草稿直接拉取） */
  apiKey: z.string().min(1).max(200),
});
export type FetchModelsInput = z.infer<typeof FetchModelsInput>;

/* ==================== SSE 事件负载 ==================== */

/**
 * 事件名（服务端写死，前端按此分发）。
 *
 * 事件名与负载结构放在共享契约里，是为了让「服务端发什么」与
 * 「前端收什么」用同一份定义 —— 两边各自写字符串常量的话，
 * 改名时必然会漏掉一处，症状是「某类事件静默不生效」。
 */
export const SSE_EVENTS = [
  'meta',
  'reasoning',
  'delta',
  'tool_call',
  'tool_result',
  'done',
  'error',
] as const;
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
  /**
   * 卡片标识。
   *
   * - 写操作：`tool_invocations` 的记录 id（确认接口要用它）；
   * - 只读操作：派生自上游调用 id —— 读工具不落 `tool_invocations`，
   *   而这个标识只需要在**一次对话内唯一**，用来让界面把
   *   「开始读取」与「读取完成」配成同一张卡片。
   */
  id: z.string(),
  /** 读 / 写。界面据此决定显示按钮，还是只显示一条可查的记录 */
  kind: z.enum(['read', 'write']),
  name: z.string(),
  /** 已通过校验（并填过默认值）的参数 —— 与最终执行的是同一份 */
  arguments: z.record(z.string(), z.unknown()),
  /**
   * 「影响范围」摘要，由**服务端**用已校验的参数生成。
   *
   * 刻意不交给前端自己拼：卡片上显示的内容与实际执行的内容必须来自
   * 同一个来源。前端拿 `arguments` 重新描述一遍，两处就会各自演化，
   * 最终出现「卡片上说创建待办 X、实际创建了 Y」这种最难发现的问题。
   */
  summary: z.string(),
  /** 是否需要用户确认（写操作一律 true） */
  requiresConfirm: z.boolean(),
  /**
   * 是否因为「本会话已批准过这个**确切地址**」而跳过了询问。
   *
   * 界面据此说明原因。静默跳过确认会让人以为工具自己跑起来了 ——
   * 而用户对「它为什么没问我」必须能立刻得到答案。
   */
  remembered: z.boolean().optional(),
  /*
   * 注意：这里**没有** `cached`。
   *
   * 是否命中缓存是**执行之后**才知道的事实，而本事件是在开始执行时推的 ——
   * 放在这里只会是一个恒为 undefined 的字段。它属于 `tool_result`。
   */
});

/**
 * `tool_result`：用户对写操作的决定已落地。
 *
 * 单独一个事件而不是复用 `delta`：界面需要据此把确认卡片从「待确认」
 * 改成「已执行 / 已取消」，并（执行成功时）显示撤销入口。
 * 靠正文里的文字去推测状态是不可靠的。
 */
export const SseToolResult = z.object({
  /** 卡片标识，与 `SseToolCall.id` 对应 */
  id: z.string(),
  /**
   * 是否直接用了缓存（**没有再访问目标站点**）。
   *
   * 与「跳过了询问」是两件事：前者是「没再发请求」，后者是「没再问用户」，
   * 两者可以各自成立，界面上也分开说明。
   */
  cached: z.boolean().optional(),
  /** 是否执行成功（拒绝与失败都是 false） */
  ok: z.boolean(),
  /** 一句话结果，直接显示在卡片上 */
  summary: z.string(),
  /** 是否可撤销（执行成功且写入了 undoPayload） */
  undoable: z.boolean(),
});
export type SseToolResult = z.infer<typeof SseToolResult>;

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
export const TOOL_STATUSES = [
  'pending',
  'confirmed',
  'rejected',
  'executed',
  /** 已执行但被用户撤销（软删除了它创建的实体） */
  'undone',
  'failed',
] as const;
export const ToolStatus = z.enum(TOOL_STATUSES);
export type ToolStatus = z.infer<typeof ToolStatus>;

/** 一条工具调用记录（支撑二次确认与撤销） */
export const ToolInvocation = z.object({
  id: z.string(),
  messageId: z.string(),
  toolName: z.string(),
  /**
   * 读 / 写。
   *
   * 必须由服务端给出，而不是让前端按工具名去猜：刷新页面后要重建
   * 待确认卡片，而卡片该显示「确认执行」还是「允许读取」取决于这个值。
   * 前端自己维护一份「哪些工具是写操作」的映射，就会在新增工具时漏掉 ——
   * 而漏掉的后果是卡片上出现错误的按钮文案。
   */
  kind: z.enum(['read', 'write']),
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

/** 已批准读取的地址 */
export const WebApproval = z.object({
  id: z.string(),
  url: z.string(),
  approvedAt: z.number().int(),
  expiresAt: z.number().int(),
});
export type WebApproval = z.infer<typeof WebApproval>;

/** 待确认工具调用的查询参数 */
export const ToolListQuery = z.object({
  /** 限定会话；不传表示全部会话 */
  sessionId: z.string().max(64).optional(),
});
export type ToolListQuery = z.infer<typeof ToolListQuery>;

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

/* ==================== AI 记忆 ==================== */

/**
 * AI 记忆：AI 助手长期记住的用户偏好、项目背景与常用约定。
 *
 * 与笔记刻意分开（见 db/schema.ts 的说明）：记忆是给 AI 用的小知识，
 * 每次对话开始时全量注入系统提示词，模型也可通过工具维护（写操作二次确认）。
 */

/** 记忆分类 */
export const MEMORY_CATEGORIES = ['preference', 'project', 'fact', 'general'] as const;

/** 分类显示名（前端渲染用，与服务端无关） */
export const MEMORY_CATEGORY_LABELS: Record<(typeof MEMORY_CATEGORIES)[number], string> = {
  preference: '偏好',
  project: '项目',
  fact: '事实',
  general: '通用',
};

/** 一条 AI 记忆 */
export const AiMemory = z.object({
  id: z.string(),
  content: z.string(),
  category: z.enum(MEMORY_CATEGORIES),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type AiMemory = z.infer<typeof AiMemory>;

/** 新建记忆（HTTP 与 AI 工具共用同一份校验） */
export const CreateMemoryInput = z.object({
  content: z.string().trim().min(1).max(500),
  category: z.enum(MEMORY_CATEGORIES).default('general'),
});
export type CreateMemoryInput = z.infer<typeof CreateMemoryInput>;
