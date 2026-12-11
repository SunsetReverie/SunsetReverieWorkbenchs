import type { MoodEntry } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 今日心情的接口测试。
 *
 * 重点验证「同一天覆盖」：这是这个模块唯一有业务含义的约束，
 * 靠界面手工点一次看不出来 —— 必须让接口测试把两次 POST 打在同一天。
 */
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

describe('★ 今日心情 · 接口', () => {
  it('四个端点未登录一律 401', async () => {
    const calls: Array<{ method: 'GET' | 'POST'; url: string; payload?: unknown }> = [
      { method: 'GET', url: '/moods/today' },
      { method: 'GET', url: '/moods' },
      { method: 'GET', url: '/moods/2026-12-10' },
      { method: 'POST', url: '/moods', payload: { date: '2026-12-10', mood: 'good' } },
    ];

    for (const call of calls) {
      const response = await request(ctx, { ...call, anonymous: true });
      expect(response.statusCode).toBe(401);
    }
  });

  it('保存后按日期读取；同一天再次保存覆盖而非新增', async () => {
    const first = dataOf<MoodEntry>(
      await request(ctx, {
        method: 'POST',
        url: '/moods',
        payload: { date: '2026-12-11', mood: 'great', note: '  很开心  ' },
      }),
    );

    expect(first.mood).toBe('great');
    expect(first.note).toBe('很开心');

    const second = dataOf<MoodEntry>(
      await request(ctx, {
        method: 'POST',
        url: '/moods',
        payload: { date: '2026-12-11', mood: 'low', note: null },
      }),
    );

    expect(second.id).toBe(first.id);
    expect(second.mood).toBe('low');
    expect(second.note).toBeNull();
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.updatedAt).toBeGreaterThanOrEqual(first.updatedAt);

    const fetched = dataOf<MoodEntry>(
      await request(ctx, { method: 'GET', url: '/moods/2026-12-11' }),
    );
    expect(fetched.mood).toBe('low');
  });

  it('历史列表按日期倒序，并支持 from/to 过滤', async () => {
    for (const [date, mood] of [
      ['2026-12-12', 'okay'],
      ['2026-12-13', 'bad'],
    ] as const) {
      await request(ctx, {
        method: 'POST',
        url: '/moods',
        payload: { date, mood },
      });
    }

    const all = dataOf<MoodEntry[]>(await request(ctx, { method: 'GET', url: '/moods?limit=100' }));
    expect(all[0]?.date).toBe('2026-12-13');

    const filtered = dataOf<MoodEntry[]>(
      await request(ctx, {
        method: 'GET',
        url: '/moods?from=2026-12-13&to=2026-12-13',
      }),
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.mood).toBe('bad');
  });

  it('非法心情档位返回 400', async () => {
    const response = await request(ctx, {
      method: 'POST',
      url: '/moods',
      payload: { date: '2026-12-14', mood: 'wonderful' },
    });
    expect(response.statusCode).toBe(400);
  });
});
