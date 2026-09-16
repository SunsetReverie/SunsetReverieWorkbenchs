import type { Paginated, Todo, TodoDetail } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 待办子任务的接口测试。
 *
 * 重点在**父任务的进度字段**（`subtaskTotal` / `subtaskDone`）：
 * 列表必须带上它，否则界面上无从知道哪一行有子任务，
 * 「展开子任务」这个功能也就无从发现。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 建一个待办（可指定父任务）。
 *
 * @param title 标题
 * @param parentId 父任务 id
 * @returns 创建出的待办
 */
async function createTodo(title: string, parentId?: string): Promise<Todo> {
  return dataOf<Todo>(
    await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title, ...(parentId ? { parentId } : {}) },
    }),
  );
}

/**
 * 取列表。
 *
 * @returns 顶层任务列表
 */
async function listTodos(): Promise<Todo[]> {
  return dataOf<Paginated<Todo>>(await request(ctx, { method: 'GET', url: '/todos?pageSize=50' }))
    .list;
}

/**
 * 按 id 查一条（从列表里取，避免与详情混用）。
 *
 * @param id 待办 id
 * @returns 待办
 */
async function findInList(id: string): Promise<Todo | undefined> {
  return (await listTodos()).find((todo) => todo.id === id);
}

describe('★ 待办子任务', () => {
  it('没有子任务时进度是 0 / 0', async () => {
    const todo = await createTodo('无子任务用例');

    expect(todo.subtaskTotal).toBe(0);
    expect(todo.subtaskDone).toBe(0);
  });

  it('★ 列表带出子任务进度（否则界面上看不出哪一行有子任务）', async () => {
    const parent = await createTodo('带子任务的父任务');
    await createTodo('子任务 A', parent.id);
    await createTodo('子任务 B', parent.id);

    const fromList = await findInList(parent.id);

    expect(fromList?.subtaskTotal).toBe(2);
    expect(fromList?.subtaskDone).toBe(0);
  });

  it('子任务自己不出现在顶层列表里', async () => {
    const parent = await createTodo('层级用例父任务');
    const child = await createTodo('层级用例子任务', parent.id);

    const list = await listTodos();

    expect(list.some((todo) => todo.id === parent.id)).toBe(true);
    expect(list.some((todo) => todo.id === child.id)).toBe(false);
  });

  it('子任务自身的进度恒为 0（只支持一层）', async () => {
    const parent = await createTodo('一层父任务');
    const child = await createTodo('一层子任务', parent.id);

    expect(child.subtaskTotal).toBe(0);
    expect(child.subtaskDone).toBe(0);
  });

  it('★ 勾完一个子任务后，父任务的 subtaskDone 跟着变', async () => {
    const parent = await createTodo('进度父任务');
    const first = await createTodo('进度子任务甲', parent.id);
    await createTodo('进度子任务乙', parent.id);

    expect((await findInList(parent.id))?.subtaskDone).toBe(0);

    await request(ctx, { method: 'POST', url: `/todos/${first.id}/toggle` });

    const after = await findInList(parent.id);
    expect(after?.subtaskTotal).toBe(2);
    expect(after?.subtaskDone).toBe(1);
  });

  it('删除子任务后父任务的进度跟着减', async () => {
    const parent = await createTodo('删除父任务');
    const child = await createTodo('删除子任务', parent.id);

    expect((await findInList(parent.id))?.subtaskTotal).toBe(1);

    await request(ctx, { method: 'DELETE', url: `/todos/${child.id}` });

    expect((await findInList(parent.id))?.subtaskTotal).toBe(0);
  });

  it('详情接口返回子任务（按 sortOrder 升序）', async () => {
    const parent = await createTodo('详情父任务');
    await createTodo('详情子任务一', parent.id);
    await createTodo('详情子任务二', parent.id);

    const detail = dataOf<TodoDetail>(
      await request(ctx, { method: 'GET', url: `/todos/${parent.id}` }),
    );

    expect(detail.subtasks.map((todo) => todo.title)).toEqual(['详情子任务一', '详情子任务二']);
    // 详情里的子任务同样带（为 0 的）进度字段，形状与 Todo 一致
    expect(detail.subtasks[0]?.subtaskTotal).toBe(0);
  });

  it('★ 子任务只支持一层：不能挂在另一个子任务下', async () => {
    const parent = await createTodo('二层父任务');
    const child = await createTodo('二层子任务', parent.id);

    const response = await request(ctx, {
      method: 'POST',
      url: '/todos',
      payload: { title: '孙任务', parentId: child.id },
    });

    expect(response.statusCode).toBe(400);
  });

  it('★ 父任务完成但子任务未完成时，给提示而不是拒绝操作', async () => {
    const parent = await createTodo('警告父任务');
    await createTodo('警告子任务', parent.id);

    const result = dataOf<{ todo: Todo; warning: string | null }>(
      await request(ctx, { method: 'POST', url: `/todos/${parent.id}/toggle` }),
    );

    // 这是**正常流程**：父任务标记完成时子任务未完成很常见
    expect(result.todo.status).toBe('done');
    expect(result.warning).toContain('1 个子任务未完成');
  });

  it('★ 标记父任务完成不会顺手改掉子任务（不能悄悄改用户没确认的数据）', async () => {
    const parent = await createTodo('不改子任务父任务');
    const child = await createTodo('不该被完成的子任务', parent.id);

    await request(ctx, { method: 'POST', url: `/todos/${parent.id}/toggle` });

    const detail = dataOf<TodoDetail>(
      await request(ctx, { method: 'GET', url: `/todos/${parent.id}` }),
    );
    const stillChild = detail.subtasks.find((todo) => todo.id === child.id);

    expect(stillChild?.status).not.toBe('done');
  });

  it('子任务全完成时父任务不再给提示', async () => {
    const parent = await createTodo('无提示父任务');
    const child = await createTodo('已完成的子任务', parent.id);

    await request(ctx, { method: 'POST', url: `/todos/${child.id}/toggle` });

    const result = dataOf<{ warning: string | null }>(
      await request(ctx, { method: 'POST', url: `/todos/${parent.id}/toggle` }),
    );

    expect(result.warning).toBeNull();
  });

  it('删除父任务会连同子任务一起软删', async () => {
    const parent = await createTodo('级联父任务');
    const child = await createTodo('级联子任务', parent.id);

    await request(ctx, { method: 'DELETE', url: `/todos/${parent.id}` });

    // 子任务不应还留在库里（否则会变成「搜得到但打不开」的孤儿）
    const detail = await request(ctx, { method: 'GET', url: `/todos/${child.id}` });
    expect(detail.statusCode).toBe(404);
  });
});
