import type { ChatSession } from '@workbench/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';
import { PAGE_CACHE_TTL_MS, clearPageCache, getReadablePage } from './web.service';

/**
 * 网页正文缓存的测试。
 *
 * ## 为什么到服务这一层来测（而不是只走 HTTP）
 *
 * 「缓存过期」需要精确控制时间。走 HTTP 就只能真的等 5 分钟，或者
 * 去改数据库里的时间戳 —— 前者不可行，后者会把测试和表结构绑死。
 * `getReadablePage` 接受注入的 `now`，于是过期这件事可以直接测。
 *
 * ## 缓存的三条性质（每条都可能被后来的「优化」破坏）
 *
 * 1. 命中时**一次网络请求都不发**（否则「缓存」就没省下什么）；
 * 2. **过期就重新抓**（否则「最新的内容」会变成一个不可信的承诺）；
 * 3. **抓失败不缓存**（否则一次临时故障会被记住整整一个 TTL）。
 */

/** 公网 IP 字面量：SSRF 校验对 IP 不查 DNS，测试因此是确定性的 */
const PUBLIC = 'http://93.184.216.34/page';
const OTHER = 'http://93.184.216.34/other';

let ctx: TestContext;
let sessionId: string;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

beforeEach(async () => {
  // 缓存按会话隔离，因此每个用例用一个新会话，天然互不干扰
  const created = dataOf<ChatSession>(
    await request(ctx, { method: 'POST', url: '/ai/sessions', payload: {} }),
  );
  sessionId = created.id;
});

/**
 * 让外网请求返回一段固定 HTML。
 *
 * @param body 响应体；传 null 表示返回 500
 * @returns 假的 fetch
 */
function stubUpstream(body: string | null = '<html><body><p>正文</p></body></html>') {
  const mock = vi.fn(async () =>
    body === null
      ? new Response('boom', { status: 500 })
      : new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' } }),
  );
  vi.stubGlobal('fetch', mock);
  return mock;
}

describe('★ 正文缓存', () => {
  it('首次读取会抓取并写入缓存', async () => {
    const fetchMock = stubUpstream();

    const page = await getReadablePage(PUBLIC, { sessionId, now: 1000 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(page.fromCache).toBe(false);
    expect(page.text).toContain('正文');
  });

  it('★ 未过期时命中缓存，**一次网络请求都不发**', async () => {
    const fetchMock = stubUpstream();

    await getReadablePage(PUBLIC, { sessionId, now: 1000 });
    const second = await getReadablePage(PUBLIC, { sessionId, now: 60_000 });

    // 这条是缓存存在的意义：命中时连一次 DNS 查询都不该发生
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.fromCache).toBe(true);
    expect(second.text).toContain('正文');
  });

  it('★ 过期之后重新抓取（而不是一直给旧内容）', async () => {
    const fetchMock = stubUpstream();

    await getReadablePage(PUBLIC, { sessionId, now: 1000 });
    const afterExpiry = await getReadablePage(PUBLIC, {
      sessionId,
      now: 1000 + PAGE_CACHE_TTL_MS + 1,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(afterExpiry.fromCache).toBe(false);
  });

  it('★ 换一个会话不会命中（缓存与批准一样按会话隔离）', async () => {
    const fetchMock = stubUpstream();
    await getReadablePage(PUBLIC, { sessionId, now: 1000 });

    const other = dataOf<ChatSession>(
      await request(ctx, { method: 'POST', url: '/ai/sessions', payload: {} }),
    );
    const page = await getReadablePage(PUBLIC, { sessionId: other.id, now: 2000 });

    expect(page.fromCache).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('不同地址各自缓存，互不影响', async () => {
    const fetchMock = stubUpstream();
    await getReadablePage(PUBLIC, { sessionId, now: 1000 });
    await getReadablePage(OTHER, { sessionId, now: 1000 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('★ 抓取失败**不写缓存**（否则一次临时故障会被记满一个 TTL）', async () => {
    const failing = stubUpstream(null);
    await expect(getReadablePage(PUBLIC, { sessionId, now: 1000 })).rejects.toThrow();
    expect(failing).toHaveBeenCalledTimes(1);

    // 站点恢复之后应当立刻能读到，而不是先吃一份「失败的缓存」
    const ok = stubUpstream();
    const page = await getReadablePage(PUBLIC, { sessionId, now: 2000 });

    expect(ok).toHaveBeenCalledTimes(1);
    expect(page.fromCache).toBe(false);
    expect(page.text).toContain('正文');
  });

  it('★ 清掉缓存之后重新抓取（撤销授权用的是这条路径）', async () => {
    const fetchMock = stubUpstream();
    await getReadablePage(PUBLIC, { sessionId, now: 1000 });

    clearPageCache(sessionId, PUBLIC);

    const page = await getReadablePage(PUBLIC, { sessionId, now: 2000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(page.fromCache).toBe(false);
  });

  it('缓存里存的是**标题**与正文，回灌时能说明来源', async () => {
    stubUpstream('<html><head><title>示例文章</title></head><body><p>正文</p></body></html>');
    await getReadablePage(PUBLIC, { sessionId, now: 1000 });

    const page = await getReadablePage(PUBLIC, { sessionId, now: 2000 });
    expect(page.title).toBe('示例文章');
    expect(page.domain).toBe('93.184.216.34');
  });

  it('无效地址不会被缓存（连键都算不出来）', async () => {
    stubUpstream();
    await expect(getReadablePage('根本不是地址', { sessionId, now: 1000 })).rejects.toThrow();
    await expect(getReadablePage('根本不是地址', { sessionId, now: 1000 })).rejects.toThrow();
  });
});
