import type { TagWithUsage, Todo, TodoStats } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 标签使用次数的**两份口径**。
 *
 * - `GET /tags`（全局字典）→ 跨模块合计，标签选择器读它
 * - `GET /todos/stats` 的 `tagCloud`（待办筛选入口）→ 只算待办
 *
 * 两份都要存在，合成的后果是具体的：全局字典里「只被笔记用过」的标签
 * 会显示用量 0（明明在用），而待办侧栏会冒出一些点进去什么都筛不出的标签。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 建一个标签。
 *
 * @param name 名称
 * @returns 标签
 */
async function createTag(name: string): Promise<TagWithUsage> {
  const response = await request(ctx, { method: 'POST', url: '/tags', payload: { name } });
  // 创建失败时立刻报出来，否则失败会指向下游断言、掩盖真实原因
  expect(response.statusCode, `创建标签失败：${response.body}`).toBe(201);

  const list = dataOf<TagWithUsage[]>(await request(ctx, { method: 'GET', url: '/tags' }));

  const created = list.find((tag) => tag.name === name);
  if (!created) throw new Error(`标签「${name}」未创建成功`);

  return created;
}

/**
 * 取某个标签的全局用量。
 *
 * @param name 标签名
 * @returns 用量；标签不存在时返回 null
 */
async function globalUsage(name: string): Promise<number | null> {
  const list = dataOf<TagWithUsage[]>(await request(ctx, { method: 'GET', url: '/tags' }));

  return list.find((tag) => tag.name === name)?.usageCount ?? null;
}

/**
 * 取待办统计里的标签云用量。
 *
 * @param name 标签名
 * @returns 用量；不在标签云里时返回 null
 */
async function todoCloudUsage(name: string): Promise<number | null> {
  const stats = dataOf<TodoStats>(await request(ctx, { method: 'GET', url: '/todos/stats' }));

  return stats.tagCloud.find((tag) => tag.name === name)?.usageCount ?? null;
}

describe('★ 标签使用次数的两份口径', () => {
  it('只被笔记用过的标签：全局用量 1，待办标签云为 0', async () => {
    const tag = await createTag('只被笔记用');
    await request(ctx, {
      method: 'POST',
      url: '/notes',
      payload: { title: '带标签的笔记', tagIds: [tag.id] },
    });

    // 全局字典如实反映
    expect(await globalUsage('只被笔记用')).toBe(1);
    // 待办侧栏只关心能筛出待办的标签
    expect(await todoCloudUsage('只被笔记用')).toBe(0);
  });

  it('只被待办用过的标签：两份口径都是 1', async () => {
    const tag = await createTag('只被待办用');
    const response = await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title: '带标签的待办', tagIds: [tag.id] },
    });
    expect(response.statusCode, `创建待办失败：${response.body}`).toBe(201);

    const created = dataOf<Todo>(response);
    expect(created.tagIds, '待办创建时没有带上标签').toEqual([tag.id]);

    expect(await globalUsage('只被待办用')).toBe(1);
    expect(await todoCloudUsage('只被待办用')).toBe(1);
  });

  it('★ 同一标签被笔记与待办同时使用：全局合计为 2', async () => {
    const tag = await createTag('跨模块共用');

    await request(ctx, {
      method: 'POST',
      url: '/notes',
      payload: { title: '共用标签的笔记', tagIds: [tag.id] },
    });
    await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title: '共用标签的待办', tagIds: [tag.id] },
    });

    expect(await globalUsage('跨模块共用')).toBe(2);
    // 待办那一份仍然只数待办
    expect(await todoCloudUsage('跨模块共用')).toBe(1);
  });

  it('★ 删掉笔记后全局用量跟着减（软删的实体不该继续计数）', async () => {
    const tag = await createTag('会被删掉的');

    const note = dataOf<{ id: string }>(
      await request(ctx, {
        method: 'POST',
        url: '/notes',
        payload: { title: '待删除的笔记', tagIds: [tag.id] },
      }),
    );

    expect(await globalUsage('会被删掉的')).toBe(1);

    await request(ctx, { method: 'DELETE', url: `/notes/${note.id}` });

    expect(await globalUsage('会被删掉的')).toBe(0);
  });

  it('新建标签的用量是 0', async () => {
    await createTag('没人用的标签');

    expect(await globalUsage('没人用的标签')).toBe(0);
  });
});
