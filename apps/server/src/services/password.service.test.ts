import type { CreatePasswordInput, PasswordCategory, PasswordEntry } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 密码管理器的接口测试。
 *
 * 走完整 HTTP 管线，重点盯住四件事：登录保护、默认隐藏方案下的数据往返
 * （接口返回原文、遮蔽交给界面）、PATCH 的局部更新语义、关键词不搜密码原文。
 */
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 新建一条记录。
 *
 * @param payload 新建入参
 * @returns 创建出的记录
 */
async function createPassword(payload: Partial<CreatePasswordInput> = {}): Promise<PasswordEntry> {
  return dataOf<PasswordEntry>(
    await request(ctx, {
      method: 'POST',
      url: '/passwords',
      payload: { title: '测试站点', password: 'secret-123', ...payload },
    }),
  );
}

describe('★ 密码管理器 · 接口', () => {
  it('五个端点未登录一律 401', async () => {
    const calls: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      url: string;
      payload?: unknown;
    }> = [
      { method: 'GET', url: '/passwords' },
      { method: 'GET', url: '/passwords/not-logged-in' },
      { method: 'POST', url: '/passwords', payload: { title: 'x', password: 'y' } },
      { method: 'PATCH', url: '/passwords/not-logged-in', payload: { title: 'x' } },
      { method: 'DELETE', url: '/passwords/not-logged-in' },
    ];

    for (const call of calls) {
      const response = await request(ctx, { ...call, anonymous: true });
      expect(response.statusCode).toBe(401);
    }
  });

  it('创建后按 id 读取，字段原样往返（含密码原文）', async () => {
    const created = await createPassword({
      title: '  GitHub  ',
      username: '  dev@example.com  ',
      password: 'P@ssw0rd-2026',
      category: 'website',
      website: '  https://www.github.com/?utm_source=test  ',
      note: '  工作账号  ',
    });

    expect(created.id).toEqual(expect.any(String));
    expect(created.title).toBe('GitHub');
    expect(created.username).toBe('dev@example.com');
    expect(created.password).toBe('P@ssw0rd-2026');
    expect(created.category).toBe('website');
    expect(created.website).toBe('https://www.github.com');
    expect(created.note).toBe('工作账号');

    const fetched = dataOf<PasswordEntry>(
      await request(ctx, { method: 'GET', url: `/passwords/${created.id}` }),
    );
    expect(fetched).toEqual(created);
  });

  it('省略可选字段时使用空串与 other 分类', async () => {
    const created = await createPassword({ title: 'Wi-Fi', password: '12345678' });
    expect(created).toMatchObject({
      username: '',
      category: 'other',
      website: '',
      note: '',
    });
  });

  it('PATCH 只改提交的字段，其余原样保留', async () => {
    const created = await createPassword({
      title: '局部更新',
      username: 'old-user',
      password: 'old-secret',
      category: 'app',
      note: '原备注',
    });

    const updated = dataOf<PasswordEntry>(
      await request(ctx, {
        method: 'PATCH',
        url: `/passwords/${created.id}`,
        payload: { password: 'new-secret', note: '  新备注  ' },
      }),
    );

    expect(updated).toMatchObject({
      id: created.id,
      title: created.title,
      username: created.username,
      password: 'new-secret',
      category: created.category,
      website: created.website,
      note: '新备注',
      createdAt: created.createdAt,
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);

    const fetched = dataOf<PasswordEntry>(
      await request(ctx, { method: 'GET', url: `/passwords/${created.id}` }),
    );
    expect(fetched.password).toBe('new-secret');
  });

  it('PATCH 可单独改分类，不影响密码与其他字段', async () => {
    const created = await createPassword({ title: '改分类', category: 'other' });
    const updated = dataOf<PasswordEntry>(
      await request(ctx, {
        method: 'PATCH',
        url: `/passwords/${created.id}`,
        payload: { category: 'finance' as PasswordCategory },
      }),
    );

    expect(updated.category).toBe('finance');
    expect(updated.password).toBe(created.password);
    expect(updated.title).toBe(created.title);
  });

  it('列表支持分类与关键词筛选，且不用密码原文搜索', async () => {
    const github = await createPassword({
      title: 'GitHub',
      username: 'dev@example.com',
      password: 'very-unique-password-xyz',
      category: 'website',
      website: 'github.com',
      note: '代码仓库',
    });
    const bank = await createPassword({
      title: '招商银行',
      username: 'bank-user',
      password: 'another-unique-password-abc',
      category: 'finance',
      note: '工资卡',
    });

    const websites = dataOf<PasswordEntry[]>(
      await request(ctx, { method: 'GET', url: '/passwords?category=website' }),
    );
    expect(websites.map((entry) => entry.id)).toContain(github.id);
    expect(websites.map((entry) => entry.id)).not.toContain(bank.id);

    const byTitle = dataOf<PasswordEntry[]>(
      await request(ctx, { method: 'GET', url: '/passwords?q=github' }),
    );
    expect(byTitle.map((entry) => entry.id)).toContain(github.id);

    const byNote = dataOf<PasswordEntry[]>(
      await request(ctx, { method: 'GET', url: '/passwords?q=工资卡' }),
    );
    expect(byNote.map((entry) => entry.id)).toEqual([bank.id]);

    const byPassword = dataOf<PasswordEntry[]>(
      await request(ctx, { method: 'GET', url: '/passwords?q=very-unique-password-xyz' }),
    );
    expect(byPassword.map((entry) => entry.id)).not.toContain(github.id);

    const limited = dataOf<PasswordEntry[]>(
      await request(ctx, { method: 'GET', url: '/passwords?limit=1' }),
    );
    expect(limited).toHaveLength(1);
  });

  it('DELETE 后按 id 读取返回 404', async () => {
    const created = await createPassword({ title: '待删除' });
    const deleted = dataOf<{ id: string }>(
      await request(ctx, { method: 'DELETE', url: `/passwords/${created.id}` }),
    );
    expect(deleted.id).toBe(created.id);

    const response = await request(ctx, { method: 'GET', url: `/passwords/${created.id}` });
    expect(response.statusCode).toBe(404);
  });

  it('空标题、空密码、非法分类、非法网址与非法 id 返回 400', async () => {
    for (const payload of [
      { title: '', password: 'x' },
      { title: 'x', password: '' },
      { title: 'x', password: 'y', category: 'holiday' },
      { title: 'x', password: 'y', website: '根本不是地址' },
    ]) {
      const response = await request(ctx, { method: 'POST', url: '/passwords', payload });
      expect(response.statusCode).toBe(400);
    }

    const response = await request(ctx, { method: 'GET', url: '/passwords?category=holiday' });
    expect(response.statusCode).toBe(400);

    for (const call of [
      { method: 'GET' as const, url: '/passwords/' },
      { method: 'PATCH' as const, url: '/passwords/', payload: { title: 'x' } },
      { method: 'DELETE' as const, url: '/passwords/' },
    ]) {
      const invalid = await request(ctx, call);
      expect(invalid.statusCode).toBe(400);
    }
  });
});
