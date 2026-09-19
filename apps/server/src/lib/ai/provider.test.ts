import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderConfig } from './provider';

/**
 * 真实 provider 的安全性质测试。
 *
 * 与 `ai.test.ts`（用假 provider 测编排）互补：这里测的是**真正发出网络请求的那段代码**，
 * 对应威胁模型 §1「API Key 泄露」的三条硬约束：
 * 未配置时不发请求、Key 不走查询串、上游报错不外泄。
 *
 * 每个用例都用 `vi.resetModules()` 重新加载模块 —— `getEnv()` 会缓存，
 * 不重置的话第二个用例读到的还是第一个用例的环境变量。
 */

/** 重新加载 provider 模块（带指定的环境变量） */
async function loadProvider(options: { key: string; baseUrl?: string }) {
  vi.resetModules();
  process.env.AI_API_KEY = options.key;
  process.env.AI_BASE_URL = options.baseUrl ?? 'https://upstream.test/v1';
  process.env.AI_MODEL = 'test-model';
  process.env.AI_TIMEOUT_MS = '5000';

  return import('./provider');
}

/** 收集一个异步生成器的全部产出（会重新抛出错误） */
async function drain<T>(generator: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of generator) out.push(item);
  return out;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.AI_API_KEY;
});

describe('★ 未配置 Key', () => {
  it('不发起任何上游请求，且错误分类为 not_configured', async () => {
    const provider = await loadProvider({ key: '' });

    await expect(
      drain(
        provider.chatCompletion({
          messages: [{ role: 'user', content: '你好' }],
          temperature: 0.7,
          stream: true,
        }),
      ),
    ).rejects.toMatchObject({ kind: 'not_configured' });

    // 这条是威胁模型验收清单的第 1 项：不是「报个错」，而是**一次请求都没发**
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('★ Key 的传递方式', () => {
  it('只放在 Authorization 头里，不出现在 URL 查询串中', async () => {
    const provider = await loadProvider({ key: 'sk-test-1234567890' });

    fetchMock.mockResolvedValue(
      new Response('data: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: '你好' }],
        temperature: 0.7,
        stream: true,
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];

    // 查询串会进日志、进代理、进浏览器历史 —— 因此绝不放 Key
    expect(url).not.toContain('sk-test');
    expect(url).not.toContain('key');
    expect(url).not.toContain('api_key');

    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer sk-test-1234567890');
  });

  it('baseUrl 只从环境变量读取（不能由请求指定，否则就是 SSRF）', async () => {
    const provider = await loadProvider({ key: 'sk-x', baseUrl: 'https://upstream.test/v1' });

    fetchMock.mockResolvedValue(
      new Response('data: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0,
        stream: true,
      }),
    );

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe('https://upstream.test/v1/chat/completions');
  });
});

describe('★ 提供商与模型（界面设置只在这两条安全边界内生效）', () => {
  /** 发一次请求并取回 fetch 的调用参数 */
  async function callOnce(input: Record<string, unknown>): Promise<{ url: string; body: unknown }> {
    const provider = await loadProvider({ key: 'sk-x', baseUrl: 'https://env.test/v1' });

    fetchMock.mockResolvedValue(
      new Response('data: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0,
        stream: true,
        ...input,
      } as never),
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, body: JSON.parse(String(init.body)) as unknown };
  }

  it('选了已知提供商用它的**写死地址**，而不是 env 的', async () => {
    const { url } = await callOnce({ provider: 'deepseek' });
    expect(url).toBe('https://api.deepseek.com/chat/completions');
  });

  it('★ 未知提供商回落到 env，绝不使用请求里的值', async () => {
    /*
     * 这是本组最重要的一条：如果这里变成「用请求里的地址」，
     * 任何能改这个设置的人（或将来某个接口漏洞）
     * 就能让服务端带着 API Key 去请求任意地址 —— 典型的 SSRF。
     */
    const { url } = await callOnce({ provider: 'evil.example.com' });
    expect(url).toBe('https://env.test/v1/chat/completions');
  });

  it('★ 请求里不存在可以指定完整地址的字段', async () => {
    // 把 baseUrl 混进 payload 也不该有任何效果
    const { url } = await callOnce({ baseUrl: 'https://attacker.test/', provider: 'nope' });
    expect(url).toBe('https://env.test/v1/chat/completions');
  });

  it('界面设的模型会覆盖 env 的', async () => {
    const { body } = await callOnce({ model: 'deepseek-reasoner' });
    expect((body as { model: string }).model).toBe('deepseek-reasoner');
  });

  it('模型名为空或只有空格时回落 env（不发出一个空的 model）', async () => {
    expect(((await callOnce({ model: '' })).body as { model: string }).model).toBe('test-model');
    expect(((await callOnce({ model: '   ' })).body as { model: string }).model).toBe('test-model');
  });
});

describe('★ 档案地址可覆盖默认地址（接口地址可手动调整）', () => {
  /** 发一次带档案配置的请求并取回实际请求的 URL */
  async function callWithConfig(config: Record<string, unknown>): Promise<string> {
    const provider = await loadProvider({ key: 'sk-x', baseUrl: 'https://env.test/v1' });

    fetchMock.mockResolvedValue(
      new Response('data: [DONE]\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0,
        stream: true,
        config,
      } as never),
    );

    return (fetchMock.mock.calls[0] as [string])[0];
  }

  it('档案里手动填写的地址优先于写死的默认地址表', async () => {
    const url = await callWithConfig({
      provider: 'deepseek',
      baseUrl: 'https://my-proxy.test/v1',
      apiKey: 'sk-x',
      model: 'm',
    });
    expect(url).toBe('https://my-proxy.test/v1/chat/completions');
  });

  it('档案地址为空时用已知供应商的写死默认地址', async () => {
    const url = await callWithConfig({
      provider: 'moonshot',
      baseUrl: '',
      apiKey: 'sk-x',
      model: 'm',
    });
    expect(url).toBe('https://api.moonshot.cn/v1/chat/completions');
  });
});

describe('fetchModels（设置页「获取模型」）', () => {
  /** 组装一份最小可用的供应商配置 */
  function config(extra: Partial<ProviderConfig> = {}): ProviderConfig {
    return { provider: 'deepseek', baseUrl: '', apiKey: 'sk-x', model: '', ...extra };
  }

  it('GET /models 并解析、去重、排序；空地址走写死的默认地址', async () => {
    const provider = await loadProvider({ key: 'sk-x' });
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const models = await provider.fetchModels(config());

    expect(models).toEqual(['a-model', 'b-model']);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/models');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-x');
  });

  it('Key 为空（或纯空白）时不发请求', async () => {
    const provider = await loadProvider({ key: 'sk-x' });

    await expect(provider.fetchModels(config({ apiKey: ' ' }))).rejects.toMatchObject({
      kind: 'not_configured',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('401 的响应体不会被带进错误信息（里面可能回显 Key）', async () => {
    const provider = await loadProvider({ key: 'sk-x' });
    fetchMock.mockResolvedValue(
      new Response('{"error":{"message":"bad key sk-secret"}}', { status: 401 }),
    );

    await expect(provider.fetchModels(config())).rejects.toThrow('API Key 无效或已过期');
  });
});

describe('★ 上游错误不外泄', () => {
  it('401 的响应体不会被带进错误信息（里面可能回显 Key）', async () => {
    const provider = await loadProvider({ key: 'sk-secret-abcdef' });

    // 模拟「上游把收到的 Key 回显在错误体里」这种真实情况
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: 'Invalid API key: sk-secret-abcdef', type: 'invalid_request_error' },
          request_id: 'req_123',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    let caught: unknown;
    try {
      await drain(
        provider.chatCompletion({
          messages: [{ role: 'user', content: 'x' }],
          temperature: 0,
          stream: true,
        }),
      );
    } catch (error) {
      caught = error;
    }

    const error = caught as { kind: string; message: string };
    expect(error.kind).toBe('not_configured');
    // 上游原文、Key、请求 id 一个都不能出现在给用户看的文案里
    expect(error.message).not.toContain('sk-secret');
    expect(error.message).not.toContain('Invalid API key');
    expect(error.message).not.toContain('req_123');
  });

  it('429 归类为 rate_limited 且可重试', async () => {
    const provider = await loadProvider({ key: 'sk-x' });
    fetchMock.mockResolvedValue(new Response('rate limited', { status: 429 }));

    await expect(
      drain(
        provider.chatCompletion({
          messages: [{ role: 'user', content: 'x' }],
          temperature: 0,
          stream: true,
        }),
      ),
    ).rejects.toMatchObject({ kind: 'rate_limited', retryable: true });
  });

  it('连接失败也归为 upstream，且不带 fetch 的原始错误', async () => {
    const provider = await loadProvider({ key: 'sk-x' });
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:443'));

    let caught: { kind: string; message: string } | undefined;
    try {
      await drain(
        provider.chatCompletion({
          messages: [{ role: 'user', content: 'x' }],
          temperature: 0,
          stream: true,
        }),
      );
    } catch (error) {
      caught = error as { kind: string; message: string };
    }

    expect(caught?.kind).toBe('upstream');
    expect(caught?.message).not.toContain('ECONNREFUSED');
    expect(caught?.message).not.toContain('10.0.0.5');
  });
});

describe('★ 工具调用参数的分片累积', () => {
  it('arguments 被拆成多片下发时能正确拼接', async () => {
    const provider = await loadProvider({ key: 'sk-x' });

    // 上游按 index 分多次下发 JSON 字符串的片段 —— 这是真实行为
    const upstream = [
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"create_todo","arguments":"{\\"ti"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"tle\\":\\"写周报\\"}"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');

    fetchMock.mockResolvedValue(
      new Response(upstream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );

    const events = await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0,
        stream: true,
      }),
    );

    const toolCall = events.find((event) => event.type === 'tool_call');
    expect(toolCall).toBeDefined();
    if (toolCall?.type === 'tool_call') {
      expect(toolCall.name).toBe('create_todo');
      // 分片拼接后必须是一个合法 JSON —— 把它当完整 JSON 读会得到残缺对象，
      // 而且多数情况下不报错，只是参数悄悄丢了字段
      expect(JSON.parse(toolCall.arguments)).toEqual({ title: '写周报' });
    }
  });

  it('流中夹杂非 JSON 的心跳时被跳过，不影响后续解析', async () => {
    const provider = await loadProvider({ key: 'sk-x' });

    const upstream = [
      'data: {"choices":[{"delta":{"content":"正常"}}]}\n\n',
      // 某些代理会插入非 JSON 的提示行
      'data: <html>upstream proxy notice</html>\n\n',
      'data: {"choices":[{"delta":{"content":"仍然继续"}}]}\n\n',
      'data: [DONE]\n\n',
    ].join('');

    fetchMock.mockResolvedValue(
      new Response(upstream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }),
    );

    const events = await drain(
      provider.chatCompletion({
        messages: [{ role: 'user', content: 'x' }],
        temperature: 0,
        stream: true,
      }),
    );

    const text = events
      .filter((event) => event.type === 'text')
      .map((event) => (event.type === 'text' ? event.text : ''))
      .join('');
    expect(text).toBe('正常仍然继续');
  });
});
