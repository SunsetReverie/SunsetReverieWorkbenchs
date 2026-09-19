import type { Paginated, Tag, Todo } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 待办标签关联的接口测试。
 *
 * 覆盖「新建待办时顺手打标签」这条链路。它此前没有任何测试，而服务端在这里
 * 有一个**静默行为**：不存在的标签 id 会被直接忽略（见 `todo.service` 的
 * `normalizeTagIds`）。静默行为没有测试兜着是有风险的 ——
 * 哪天它变成抛错，前端只会看到一个没头没尾的失败，且没有人会立刻想到是标签。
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
 * @param name 标签名（同一个测试上下文内必须唯一）
 * @param scope 标签作用域（默认 todo，与被测的待办链路一致）
 * @returns 标签
 */
async function createTag(name: string, scope: Tag['scope'] = 'todo'): Promise<Tag> {
  return dataOf<Tag>(
    await request(ctx, { method: 'POST', url: '/tags', payload: { name, scope } }),
  );
}

/**
 * 建一个待办。
 *
 * @param title 标题
 * @param tagIds 关联的标签 id（不传则不带该字段，与前端「没选标签」一致）
 * @returns 创建出的待办
 */
async function createTodo(title: string, tagIds?: string[]): Promise<Todo> {
  return dataOf<Todo>(
    await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title, ...(tagIds ? { tagIds } : {}) },
    }),
  );
}

/**
 * 从列表里找一条。
 *
 * @param id 待办 id
 * @returns 待办；不在列表里时 undefined
 */
async function findInList(id: string): Promise<Todo | undefined> {
  const list = dataOf<Paginated<Todo>>(
    await request(ctx, { method: 'GET', url: '/todos?pageSize=50' }),
  ).list;
  return list.find((todo) => todo.id === id);
}

describe('待办标签关联', () => {
  it('★ 创建时带上 tagIds，返回值与列表都带上标签', async () => {
    const tag = await createTag('打卡-创建带标签');
    const todo = await createTodo('带标签的新建', [tag.id]);

    expect(todo.tagIds).toEqual([tag.id]);
    // 列表是「新建后立刻看到标签」的真实路径，单独断言一次
    expect((await findInList(todo.id))?.tagIds).toEqual([tag.id]);
  });

  it('不带 tagIds 时是空数组（而不是 null / undefined）', async () => {
    const todo = await createTodo('不带标签的新建');

    expect(todo.tagIds).toEqual([]);
  });

  it('★ 不存在的标签 id 被静默忽略，而不是让整个创建失败', async () => {
    const tag = await createTag('打卡-忽略幽灵');
    const todo = await createTodo('含幽灵标签的新建', [tag.id, 'not-a-real-tag-id']);

    // 真实存在的留下，幽灵 id 丢掉 —— 用户感知不到，但数据是干净的
    expect(todo.tagIds).toEqual([tag.id]);
  });

  it('重复的标签 id 会去重', async () => {
    const tag = await createTag('打卡-去重');
    const todo = await createTodo('重复标签的新建', [tag.id, tag.id]);

    expect(todo.tagIds).toEqual([tag.id]);
  });

  it('更新时是全量替换而不是追加', async () => {
    const first = await createTag('打卡-替换甲');
    const second = await createTag('打卡-替换乙');
    const todo = await createTodo('替换标签用例', [first.id]);

    const updated = dataOf<Todo>(
      await request(ctx, {
        method: 'PATCH',
        url: `/todos/${todo.id}`,
        payload: { tagIds: [second.id] },
      }),
    );

    expect(updated.tagIds).toEqual([second.id]);
  });

  it('更新时传空数组会清空标签', async () => {
    const tag = await createTag('打卡-清空');
    const todo = await createTodo('清空标签用例', [tag.id]);

    const updated = dataOf<Todo>(
      await request(ctx, {
        method: 'PATCH',
        url: `/todos/${todo.id}`,
        payload: { tagIds: [] },
      }),
    );

    expect(updated.tagIds).toEqual([]);
  });

  it('★ 别的作用域的标签 id 被静默剔除（跨域引用不生效）', async () => {
    // 标签按模块隔离：note 标签即使 id 真实存在，也不能挂到待办上
    const noteTag = await createTag('打卡-跨域-笔记标签', 'note');
    const todo = await createTodo('挂了笔记标签的新建', [noteTag.id]);

    expect(todo.tagIds).toEqual([]);
  });
});
