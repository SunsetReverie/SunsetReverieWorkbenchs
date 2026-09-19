import { pickTagColor } from '@workbench/core';
import { TAG_COLORS, type Tag } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 标签颜色的自动分配。
 *
 * 创建时未指定颜色 → 服务端按名称哈希落一个稳定预置色
 * （契约注释承诺过的行为，见 shared/contracts/tag.ts 与 core/tag/color）。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

describe('★ 创建标签时的自动配色', () => {
  it('未传 color 时按名称哈希落库，而不是存 null', async () => {
    const created = dataOf<Tag>(
      await request(ctx, {
        method: 'POST',
        url: '/tags',
        payload: { name: '自动配色', scope: 'todo' },
      }),
    );

    expect(created.color).toBe(pickTagColor('自动配色'));
    expect(TAG_COLORS).toContain(created.color);
  });

  it('显式传入 color 时尊重传入值', async () => {
    const created = dataOf<Tag>(
      await request(ctx, {
        method: 'POST',
        url: '/tags',
        payload: { name: '指定配色', scope: 'todo', color: 'pink' },
      }),
    );

    expect(created.color).toBe('pink');
  });
});
