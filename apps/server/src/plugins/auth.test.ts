import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@workbench/shared';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 鉴权双通道（Cookie / Bearer）。
 *
 * 盯四件事，其中第 1 条是**回归线**（浏览器形态一点都不能变）：
 * 1. Cookie 通道照常可用；
 * 2. Bearer 通道可用（桌面端形态）；
 * 3. **带了 Bearer 就不再回退 Cookie** —— 两种凭据同时存在时，身份必须是确定的，
 *    否则「这条请求以谁的身份通过」会变成难以复现的安全问题；
 * 4. 两个通道都无效时 401。
 *
 * 另外覆盖「登录响应要不要下发 token」：只有显式声明 `X-Client: desktop` 才给。
 * 若浏览器端也拿到 token，httpOnly 对 XSS 的防护就白做了。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

describe('鉴权通道', () => {
  it('Cookie 通道可用（浏览器回归线）', async () => {
    const res = await request(ctx, { method: 'GET', url: '/auth/me' });
    expect(res.statusCode).toBe(200);
  });

  it('Bearer 通道可用（桌面端形态）', async () => {
    const res = await request(ctx, {
      method: 'GET',
      url: '/auth/me',
      anonymous: true,
      headers: { authorization: `Bearer ${ctx.token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(dataOf<{ username: string }>(res).username).toBe('local');
  });

  it('Bearer 前缀大小写不敏感', async () => {
    const res = await request(ctx, {
      method: 'GET',
      url: '/auth/me',
      anonymous: true,
      headers: { authorization: `bearer ${ctx.token}` },
    });
    expect(res.statusCode).toBe(200);
  });

  it('带无效 Bearer 时不回退到有效的 Cookie（身份必须确定）', async () => {
    const res = await request(ctx, {
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: 'Bearer 这是一个不存在的token' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('Bearer 为空串时视为未提供凭据（同样不回退 Cookie）', async () => {
    const res = await request(ctx, {
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: 'Bearer ' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('两个通道都无效时 401', async () => {
    const res = await request(ctx, { method: 'GET', url: '/auth/me', anonymous: true });
    expect(res.statusCode).toBe(401);
  });
});

describe('登录响应是否下发 token', () => {
  /**
   * 发一次登录请求。
   *
   * @param headers 附加请求头
   * @returns 响应体
   */
  async function login(headers: Record<string, string> = {}): Promise<{ token?: string }> {
    const res = await request(ctx, {
      method: 'POST',
      url: '/auth/login',
      payload: { password: 'test-password-1' },
      anonymous: true,
      headers,
    });
    expect(res.statusCode).toBe(200);
    return dataOf<{ token?: string }>(res);
  }

  it('浏览器（不带 X-Client）：响应体不含 token', async () => {
    expect((await login()).token).toBeUndefined();
  });

  it('桌面端（X-Client: desktop）：下发 token，且该 token 立即可用', async () => {
    const data = await login({ 'x-client': 'desktop' });
    expect(typeof data.token).toBe('string');

    const me = await request(ctx, {
      method: 'GET',
      url: '/auth/me',
      anonymous: true,
      headers: { authorization: `Bearer ${data.token}` },
    });
    expect(me.statusCode).toBe(200);
  });
});

describe('初始化参数校验的具体提示', () => {
  it('密码过短时说明最少位数', async () => {
    const res = await request(ctx, {
      method: 'POST',
      url: '/auth/setup',
      payload: { displayName: '测试', password: '123456' },
      anonymous: true,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(String(res.json().message)).toContain('至少 8 位');
  });

  it('密码缺字母或数字时说明复杂度要求', async () => {
    const res = await request(ctx, {
      method: 'POST',
      url: '/auth/setup',
      payload: { displayName: '测试', password: 'abcdefgh' },
      anonymous: true,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toContain('字母与数字');
  });
});
