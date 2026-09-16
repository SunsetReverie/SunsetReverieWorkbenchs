import { decodeSse, parseSseData } from '@workbench/core';
import type { AiErrorKind } from '@workbench/shared';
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

  if (!env.AI_API_KEY) {
    // 未配置时**不发起任何请求** —— 这一点在验收清单里是硬要求
    throw new UpstreamError(
      'not_configured',
      '尚未配置 AI API Key，请前往设置 → AI 助手查看配置方式',
      false,
    );
  }

  // baseUrl 只从 .env 读取，**接口层面不可设置**。
  // 若允许请求指定，它就成了 SSRF：让服务端带着 Key 去请求任意地址（含内网）
  const url = `${env.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`;

  return {
    url,
    init: {
      method: 'POST',
      headers: {
        // Key 走头部而不是查询串
        Authorization: `Bearer ${env.AI_API_KEY}`,
        'Content-Type': 'application/json',
        Accept: input.stream ? 'text/event-stream' : 'application/json',
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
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
