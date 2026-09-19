import { decodeSse, parseSseData } from '@workbench/core';
import { AI_PROVIDER_BASE_URLS, type AiErrorKind } from '@workbench/shared';
import { getEnv } from '../../config/env';

/**
 * 上游模型服务（OpenAI 兼容协议）。
 *
 * 本文件是**唯一**接触 API Key 的地方，因此有两条硬约束：
 *
 * 1. **Key 只经 `Authorization` 头传递**，绝不放查询串 ——
 *    查询串会进日志、进浏览器历史、进中间层。
 * 2. **上游的响应体不向外抛**。错误只映射成我们自己的 `AiErrorKind` 与文案 ——
 *    上游 401 的响应体里常回显收到的 Key 或请求详情（见威胁模型 §1）。
 */

/** 归一化后的上游事件 */
export type ProviderEvent =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | { type: 'tool_call'; id: string; name: string; arguments: string }
  | { type: 'usage'; prompt: number; completion: number }
  | { type: 'finish'; reason: string };

/** 上游调用失败（已归一化，**不含上游原文**） */
export class UpstreamError extends Error {
  /** 错误分类 */
  readonly kind: AiErrorKind;
  /** 是否值得让用户重试 */
  readonly retryable: boolean;

  /**
   * @param kind 错误分类
   * @param message 给用户看的文案（绝不来自上游）
   * @param retryable 是否可重试
   */
  constructor(kind: AiErrorKind, message: string, retryable: boolean) {
    super(message);
    this.name = 'UpstreamError';
    this.kind = kind;
    this.retryable = retryable;
  }
}

/**
 * 已知提供商的默认地址表（**单一来源在 @workbench/shared**，界面占位提示同源）。
 *
 * ⚠️ 默认地址**必须写死在表里**，不能让请求体传入任意地址 ——
 * 那会立刻变成 SSRF：服务端带着 API Key 去请求任何地方，包括内网。
 * 档案里的自定义地址（已知供应商的手动覆盖、custom）来自**本地设置库**
 * （登录用户在设置界面配置），而不是请求体 —— 请求体永远不能决定请求发往哪里。
 */
/** 已知供应商的 key（不含 custom） */
type KnownProviderKey = keyof typeof AI_PROVIDER_BASE_URLS;

/**
 * 一次调用实际使用的供应商配置（由 ai.service 从设置档案或 .env 解析出）。
 */
export interface ProviderConfig {
  /** 提供商标识（已知提供商走写死地址表，custom 用 baseUrl） */
  provider: string;
  /** 自定义地址（仅 custom 档案有值） */
  baseUrl: string;
  /** API Key */
  apiKey: string;
  /** 模型名 */
  model: string;
}

/** 调用入参 */
export interface ChatCompletionInput {
  /** 消息（已组装好，含 system） */
  messages: Array<{ role: string; content: string }>;
  /** 温度 */
  temperature: number;
  /** 是否流式 */
  stream: boolean;
  /** 工具定义（OpenAI 格式）；为空表示不带工具 */
  tools?: unknown[];
  /** 外部中断信号 */
  signal?: AbortSignal;
  /**
   * 供应商配置（来自设置档案，或 .env 的兜底值）。
   *
   * 不传时回落 `.env` + 旧版 `provider`/`model` 参数（兼容既有调用方）。
   */
  config?: ProviderConfig | null;
  /**
   * @deprecated 旧版单选提供商（来自界面设置）。只用来在**写死的**地址表里
   * 选一个，因此界面能改它而不会引入 SSRF。被 `config` 取代。
   */
  provider?: string;
  /** @deprecated 旧版模型名（来自界面设置）。不传回落 `.env` 的 `AI_MODEL`。被 `config` 取代 */
  model?: string;
}

/**
 * 构造上游请求。
 *
 * @param input 调用入参
 * @returns 可直接交给 fetch 的 url 与 init
 * @throws UpstreamError 未配置 Key
 */
function buildRequest(input: ChatCompletionInput): { url: string; init: RequestInit } {
  const env = getEnv();

  /*
   * 配置优先级：设置档案（config）> 旧版 provider/model 参数 > .env。
   * 档案的 Key 为空视为「这份档案不可用」，整体回落 .env ——
   * 与「未配置时不发起任何请求」的硬要求一致。
   */
  const cfg = input.config && input.config.apiKey.trim() !== '' ? input.config : null;

  const apiKey = cfg?.apiKey ?? env.AI_API_KEY;
  if (!apiKey) {
    // 未配置时**不发起任何请求** —— 这一点在验收清单里是硬要求
    throw new UpstreamError(
      'not_configured',
      '尚未配置 AI API Key，请前往设置 → AI 助手查看配置方式',
      false,
    );
  }

  /*
   * baseUrl 的取值来源（均不可被请求体影响）：
   * 1. 档案里**用户手动填写的地址**（接口地址可能变更，允许覆盖默认值；
   *    来自本地设置库，只有登录用户能写，与 custom 同信任级别）；
   * 2. **写死的已知提供商默认地址表**（AI_PROVIDER_BASE_URLS）；
   * 3. `.env` 的 `AI_BASE_URL`（无档案或档案未填地址时的兜底）。
   */
  const baseUrl = cfg
    ? cfg.baseUrl.trim() ||
      AI_PROVIDER_BASE_URLS[cfg.provider as KnownProviderKey] ||
      env.AI_BASE_URL
    : ((input.provider ? AI_PROVIDER_BASE_URLS[input.provider as KnownProviderKey] : undefined) ??
      env.AI_BASE_URL);
  const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`;

  return {
    url,
    init: {
      method: 'POST',
      headers: {
        // Key 走头部而不是查询串
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: input.stream ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify({
        // 界面里设了就用界面的，否则用 .env —— 设置项不能是「存了但没用」
        model: cfg?.model?.trim() || input.model?.trim() || env.AI_MODEL,
        messages: input.messages,
        temperature: input.temperature,
        stream: input.stream,
        ...(input.stream ? { stream_options: { include_usage: true } } : {}),
        ...(input.tools && input.tools.length > 0 ? { tools: input.tools } : {}),
      }),
      ...(input.signal ? { signal: input.signal } : {}),
    },
  };
}

/**
 * 把 HTTP 状态码映射成错误分类。
 *
 * @param status 状态码
 * @returns 分类与文案
 */
function classifyStatus(status: number): {
  kind: AiErrorKind;
  message: string;
  retryable: boolean;
} {
  if (status === 401 || status === 403) {
    // 上游的 401 响应体里可能回显 Key，因此**不回显任何上游原文**
    return {
      kind: 'not_configured',
      message: 'API Key 无效或已过期，请在服务端配置中更新',
      retryable: false,
    };
  }
  if (status === 429) {
    return { kind: 'rate_limited', message: 'AI 服务繁忙，请稍后再试', retryable: true };
  }
  if (status >= 500) {
    return { kind: 'upstream', message: 'AI 服务暂时不可用', retryable: true };
  }
  // 4xx：多数是请求本身有问题（模型名不存在、上下文超长）
  return {
    kind: 'bad_request',
    message: '请求被 AI 服务拒绝，请检查模型名或缩短对话',
    retryable: false,
  };
}

/** 工具调用的累积状态 */
interface PartialToolCall {
  id: string;
  name: string;
  /** arguments 是**分片**下发的字符串，必须逐片拼接 */
  arguments: string;
}

/**
 * 读取上游的流式响应，产出归一化事件。
 *
 * ⚠️ 两个容易踩的点：
 *
 * 1. **工具调用的 `arguments` 是流式分片**：上游按 `index` 分多次下发 JSON 字符串的片段，
 *    必须按下标累积后再解析。把它当成一个完整 JSON 读，会得到一个残缺的对象 ——
 *    而且多数情况下不报错，只是参数悄悄丢了几个字段。
 * 2. **`[DONE]` 不是 JSON**：OpenAI 协议用 `data: [DONE]` 表示结束，
 *    直接 `JSON.parse` 会抛错。
 *
 * @param response 上游响应
 * @yields 归一化事件
 * @throws UpstreamError 上游中途报错
 */
async function* readStream(response: Response): AsyncGenerator<ProviderEvent> {
  if (!response.body) {
    throw new UpstreamError('upstream', 'AI 服务返回了空响应', true);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let buffer = '';

  /** 按下标累积的工具调用 */
  const toolCalls = new Map<number, PartialToolCall>();

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const { events, rest } = decodeSse(buffer);
      buffer = rest;

      for (const event of events) {
        if (event.data === '[DONE]') {
          yield { type: 'finish', reason: 'stop' };
          continue;
        }

        const payload = parseSseData<Record<string, unknown>>(event);
        // 非 JSON 的心跳/代理提示：跳过而不是崩溃
        if (!payload) continue;

        // 用量信息（开了 stream_options.include_usage 后单独一帧）
        const usage = payload.usage as
          { prompt_tokens?: number; completion_tokens?: number } | undefined;
        if (usage) {
          yield {
            type: 'usage',
            prompt: Number(usage.prompt_tokens ?? 0),
            completion: Number(usage.completion_tokens ?? 0),
          };
        }

        const choices = payload.choices as
          | Array<{
              delta?: {
                content?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<{
                  index?: number;
                  id?: string;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>
          | undefined;

        const choice = choices?.[0];
        if (!choice) continue;

        if (choice.delta?.content) {
          yield { type: 'text', text: choice.delta.content };
        }

        if (choice.delta?.reasoning_content) {
          yield { type: 'reasoning', text: choice.delta.reasoning_content };
        }

        for (const fragment of choice.delta?.tool_calls ?? []) {
          const index = fragment.index ?? 0;
          const current = toolCalls.get(index) ?? { id: '', name: '', arguments: '' };

          // 分片累积：id 与 name 只在第一片出现，arguments 每片都可能带一段
          if (fragment.id) current.id = fragment.id;
          if (fragment.function?.name) current.name = fragment.function.name;
          if (fragment.function?.arguments) current.arguments += fragment.function.arguments;

          toolCalls.set(index, current);
        }

        if (choice.finish_reason === 'tool_calls' || choice.finish_reason === 'tool_call') {
          // 收尾：把累积好的调用一次性交出去
          for (const [index, call] of toolCalls) {
            yield {
              type: 'tool_call',
              id: call.id || `call_${index}`,
              name: call.name,
              arguments: call.arguments,
            };
          }
          toolCalls.clear();
          yield { type: 'finish', reason: 'tool_pending' };
          continue;
        }

        if (choice.finish_reason) {
          yield { type: 'finish', reason: choice.finish_reason };
        }
      }
    }
  } finally {
    // 提前中断（用户点停止）时必须主动取消，否则连接会一直挂着
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * 调用上游并产出归一化事件流。
 *
 * @param input 调用入参
 * @yields 归一化事件
 * @throws UpstreamError 未配置 Key / 上游报错 / 超时
 */
export async function* chatCompletion(input: ChatCompletionInput): AsyncGenerator<ProviderEvent> {
  const { url, init } = buildRequest(input);

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    if (aborted) throw new UpstreamError('timeout', '生成已中断', false);

    // 连接失败：不把 fetch 的原始错误抛给用户（可能含请求详情）
    throw new UpstreamError('upstream', '无法连接 AI 服务，请检查网络与服务地址', true);
  }

  if (!response.ok) {
    const classified = classifyStatus(response.status);
    // ⚠️ 刻意**不读 response.text()**：读了就有把它带出去的风险。
    // 这里只留下状态码用于服务端日志，用户侧只看到我们自己的文案
    throw new UpstreamError(classified.kind, classified.message, classified.retryable);
  }

  if (!input.stream) {
    // 非流式：同样只取标准化字段，不透传上游结构
    const payload = (await response.json()) as Record<string, unknown>;
    const choices = payload.choices as Array<{ message?: { content?: string } }> | undefined;
    const usage = payload.usage as
      { prompt_tokens?: number; completion_tokens?: number } | undefined;

    const text = choices?.[0]?.message?.content ?? '';
    if (text) yield { type: 'text', text };
    if (usage) {
      yield {
        type: 'usage',
        prompt: Number(usage.prompt_tokens ?? 0),
        completion: Number(usage.completion_tokens ?? 0),
      };
    }
    yield { type: 'finish', reason: 'stop' };
    return;
  }

  yield* readStream(response);
}

/** 拉取模型列表的默认超时（毫秒）：列表请求应当很快，超时说明地址或 Key 有问题 */
const MODELS_TIMEOUT_MS = 15_000;

/**
 * 拉取上游的模型列表（OpenAI 兼容 `GET /models`）。
 *
 * 供设置页「获取模型」使用：用户填好 Key 后直接拉取可选模型，
 * 不必去供应商文档里查模型名。安全约束与 chatCompletion 相同：
 * Key 只走 Authorization 头；错误只映射成我们自己的分类与文案，
 * 绝不透传上游响应体（401 的响应体里可能回显 Key）。
 *
 * @param config 供应商配置（来自设置档案草稿）
 * @param signal 外部中断信号；缺省 15 秒超时
 * @returns 模型 id 列表（去重、升序）
 * @throws UpstreamError 未配置 Key / 上游报错 / 网络失败
 */
export async function fetchModels(config: ProviderConfig, signal?: AbortSignal): Promise<string[]> {
  if (config.apiKey.trim() === '') {
    // 与 chat 一致：未配置 Key 时**不发起任何请求**
    throw new UpstreamError('not_configured', '尚未配置 API Key，请先填写', false);
  }

  const env = getEnv();
  const baseUrl =
    config.baseUrl.trim() ||
    AI_PROVIDER_BASE_URLS[config.provider as KnownProviderKey] ||
    env.AI_BASE_URL;
  const url = `${baseUrl.replace(/\/$/, '')}/models`;

  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        // Key 走头部而不是查询串
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'application/json',
      },
      signal: signal ?? AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
  } catch (error) {
    const aborted =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    if (aborted) throw new UpstreamError('timeout', '获取模型列表超时，请稍后再试', true);

    // 连接失败：不把 fetch 的原始错误抛给用户（可能含请求详情）
    throw new UpstreamError('upstream', '无法连接 AI 服务，请检查网络与接口地址', true);
  }

  if (!response.ok) {
    const classified = classifyStatus(response.status);
    // ⚠️ 刻意**不读 response.text()**：避免把可能回显 Key 的原文带出去
    throw new UpstreamError(classified.kind, classified.message, classified.retryable);
  }

  const payload = (await response.json()) as { data?: Array<{ id?: unknown }> };
  return [
    ...new Set(
      (payload.data ?? [])
        .map((item) => (typeof item.id === 'string' ? item.id : ''))
        .filter((id) => id !== ''),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

/** 单次向量请求的默认超时（毫秒）：embedding 是轻量请求，超时多半是配置问题 */
const EMBEDDING_TIMEOUT_MS = 30_000;

/** 向量调用入参 */
export interface EmbeddingInput {
  /** 待向量化的文本（顺序即返回顺序） */
  texts: string[];
  /** 向量模型名（与对话模型分开，如 doubao-embedding） */
  model: string;
  /** 供应商配置（地址与 Key 来自设置档案或 .env） */
  config?: ProviderConfig | null;
  /** 外部中断信号 */
  signal?: AbortSignal;
}

/**
 * 生成文本向量（OpenAI 兼容 `POST /embeddings`）。
 *
 * 安全约束与 chatCompletion / fetchModels 完全一致：
 * Key 只走 Authorization 头；错误只映射成我们自己的分类与文案，
 * 绝不透传上游响应体（401 的响应体里可能回显 Key）。
 *
 * @param input 调用入参
 * @returns 向量列表（与入参 texts 一一对应）
 * @throws UpstreamError 未配置 Key / 上游报错 / 网络失败
 */
export async function createEmbeddings(input: EmbeddingInput): Promise<Float32Array[]> {
  const env = getEnv();

  /*
   * 配置优先级与 chat 一致：档案（config）> .env。
   * 档案 Key 为空视为「这份档案不可用」，整体回落 .env。
   */
  const cfg = input.config && input.config.apiKey.trim() !== '' ? input.config : null;

  const apiKey = cfg?.apiKey ?? env.AI_API_KEY;
  if (!apiKey) {
    throw new UpstreamError(
      'not_configured',
      '尚未配置 AI API Key，请前往设置 → AI 助手查看配置方式',
      false,
    );
  }

  const baseUrl =
    cfg?.baseUrl.trim() ||
    (cfg ? AI_PROVIDER_BASE_URLS[cfg.provider as KnownProviderKey] : undefined) ||
    env.AI_BASE_URL;
  const url = `${baseUrl.replace(/\/$/, '')}/embeddings`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        // Key 走头部而不是查询串
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: input.model, input: input.texts }),
      signal: input.signal ?? AbortSignal.timeout(EMBEDDING_TIMEOUT_MS),
    });
  } catch (error) {
    const aborted =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    if (aborted) throw new UpstreamError('timeout', '生成向量超时，请稍后再试', true);

    // 连接失败：不把 fetch 的原始错误抛给用户（可能含请求详情）
    throw new UpstreamError('upstream', '无法连接 AI 服务，请检查网络与接口地址', true);
  }

  if (!response.ok) {
    const classified = classifyStatus(response.status);
    // ⚠️ 刻意**不读 response.text()**：避免把可能回显 Key 的原文带出去
    throw new UpstreamError(classified.kind, classified.message, classified.retryable);
  }

  const payload = (await response.json()) as {
    data?: Array<{ index?: unknown; embedding?: unknown }>;
  };

  /*
   * 按 index 排齐后再取 embedding：OpenAI 协议保证有序，
   * 但部分兼容实现不保证 —— 防御性排序的成本为零，
   * 而错位会让「文本 A 的向量」被当成「文本 B 的」，检索结果完全失真且无从排查。
   */
  return (payload.data ?? [])
    .slice()
    .sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0))
    .map((item) =>
      Array.isArray(item.embedding)
        ? Float32Array.from(item.embedding as number[])
        : new Float32Array(0),
    );
}
