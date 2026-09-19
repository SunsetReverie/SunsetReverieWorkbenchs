import type { TagScope, TagWithUsage, Todo, TodoStats } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 标签使用次数的**两份口径**（标签已按模块隔离）。
 *
 * - `GET /tags?scope=…`（模块字典）→ 本作用域内的关联合计，标签选择器读它
 * - `GET /todos/stats` 的 `tagCloud`（待办筛选入口）→ 只算待办，且只含 todo 标签
 *
 * 隔离之后两份口径的差异缩小成了「是否排除软删实体」这一层，
 * 但「跨域引用不生效」「同名标签互不冲突」是新的关键行为，必须钉住。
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
 * @param name 名称（同一作用域内必须唯一）
 * @param scope 作用域
 * @returns 标签
 */
async function createTag(name: string, scope: TagScope): Promise<TagWithUsage> {
  const response = await request(ctx, {
    method: 'POST',
    url: '/tags',
    payload: { name, scope },
  });
  // 创建失败时立刻报出来，否则失败会指向下游断言、掩盖真实原因
  expect(response.statusCode, `创建标签失败：${response.body}`).toBe(201);

  const created = await findInDict(name, scope);
  if (!created) throw new Error(`标签「${name}」(${scope}) 未出现在字典里`);

  return created;
}

/**
 * 在指定作用域的字典里找标签。
 *
 * @param name 名称
 * @param scope 作用域
 * @returns 标签；不在该作用域字典里时返回 null
 */
async function findInDict(name: string, scope: TagScope): Promise<TagWithUsage | null> {
  const list = dataOf<TagWithUsage[]>(
    await request(ctx, { method: 'GET', url: `/tags?scope=${scope}` }),
  );

  return list.find((tag) => tag.name === name) ?? null;
}

/**
 * 取某个标签在本作用域字典里的用量。
 *
 * @param name 标签名
 * @param scope 作用域
 * @returns 用量；标签不在该作用域字典里时返回 null
 */
async function dictUsage(name: string, scope: TagScope): Promise<number | null> {
  return (await findInDict(name, scope))?.usageCount ?? null;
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
  it('只被笔记用过的标签：note 字典用量 1，且不出现在 todo 字典里', async () => {
    const tag = await createTag('只被笔记用', 'note');
    await request(ctx, {
      method: 'POST',
      url: '/notes',
      payload: { title: '带标签的笔记', tagIds: [tag.id] },
    });

    // 本作用域字典如实反映
    expect(await dictUsage('只被笔记用', 'note')).toBe(1);
    // 隔离后 todo 字典里根本没有它（而不是「有但用量 0」）
    expect(await findInDict('只被笔记用', 'todo')).toBeNull();
    expect(await todoCloudUsage('只被笔记用')).toBeNull();
  });

  it('只被待办用过的标签：两份口径都是 1', async () => {
    const tag = await createTag('只被待办用', 'todo');
    const response = await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title: '带标签的待办', tagIds: [tag.id] },
    });
    expect(response.statusCode, `创建待办失败：${response.body}`).toBe(201);

    const created = dataOf<Todo>(response);
    expect(created.tagIds, '待办创建时没有带上标签').toEqual([tag.id]);

    expect(await dictUsage('只被待办用', 'todo')).toBe(1);
    expect(await todoCloudUsage('只被待办用')).toBe(1);
  });

  it('★ 同名标签在两个模块各自独立：id 不同、用量各算各的', async () => {
    const noteTag = await createTag('同名隔离', 'note');
    const todoTag = await createTag('同名隔离', 'todo');

    // 同名不冲突：是两个不同的标签
    expect(noteTag.id).not.toBe(todoTag.id);

    await request(ctx, {
      method: 'POST',
      url: '/notes',
      payload: { title: '同名标签的笔记', tagIds: [noteTag.id] },
    });
    await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title: '同名标签的待办', tagIds: [todoTag.id] },
    });

    // 各作用域只统计自己的关联
    expect(await dictUsage('同名隔离', 'note')).toBe(1);
    expect(await dictUsage('同名隔离', 'todo')).toBe(1);
  });

  it('★ 删掉笔记后 note 字典用量跟着减（软删的实体不该继续计数）', async () => {
    const tag = await createTag('会被删掉的', 'note');

    const note = dataOf<{ id: string }>(
      await request(ctx, {
        method: 'POST',
        url: '/notes',
        payload: { title: '待删除的笔记', tagIds: [tag.id] },
      }),
    );

    expect(await dictUsage('会被删掉的', 'note')).toBe(1);

    await request(ctx, { method: 'DELETE', url: `/notes/${note.id}` });

    expect(await dictUsage('会被删掉的', 'note')).toBe(0);
  });

  it('新建标签的用量是 0', async () => {
    await createTag('没人用的标签', 'todo');

    expect(await dictUsage('没人用的标签', 'todo')).toBe(0);
  });
});
