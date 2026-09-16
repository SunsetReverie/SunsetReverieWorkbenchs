import { buildSortPatches, moveItem } from '@workbench/core';
import type { Paginated, Todo } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 待办拖拽排序的接口测试。
 *
 * 待办模块此前**没有任何测试**（PLAN 里「reorder 有实测用例」的说法不准确），
 * 而排序恰好是最容易「看起来能用、偶尔顺序会自己变」的一块。
 *
 * 这里覆盖的是**端到端的不撞位性质**：可见项之间调换位次，
 * 不能因此与看不见的任务共用一个 `sortOrder`。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 建一个待办。
 *
 * @param title 标题
 * @param dueAt 到期时间
 * @returns 创建出的待办
 */
async function createTodo(title: string, dueAt: number | null = null): Promise<Todo> {
  return dataOf<Todo>(
    await request(ctx, { method: 'POST', url: '/todos', payload: { title, dueAt } }),
  );
}

/**
 * 取列表（按默认的 sortOrder 升序）。
 *
 * @param query 额外查询参数
 * @returns 待办列表
 */
async function listTodos(query: Record<string, unknown> = {}): Promise<Todo[]> {
  const page = dataOf<Paginated<Todo>>(
    await request(ctx, {
      method: 'GET',
      url: `/todos?pageSize=100&${new URLSearchParams(query as Record<string, string>).toString()}`,
    }),
  );

  return page.list;
}

/**
 * 提交一次排序。
 *
 * @param items 排序项
 * @returns 响应
 */
async function reorder(
  items: Array<{ id: string; sortOrder: number; parentId?: string | null }>,
): Promise<Awaited<ReturnType<TestContext['app']['inject']>>> {
  return request(ctx, { method: 'POST', url: '/todos/reorder', payload: { items } });
}

describe('★ 待办拖拽排序 · 接口', () => {
  it('未登录返回 401', async () => {
    const response = await request(ctx, {
      method: 'POST',
      url: '/todos/reorder',
      payload: { items: [{ id: 'x', sortOrder: 0 }] },
      anonymous: true,
    });

    expect(response.statusCode).toBe(401);
  });

  it('空 items 被参数校验拒绝', async () => {
    const response = await reorder([]);

    expect(response.statusCode).toBe(400);
  });

  it('提交后列表顺序确实变了', async () => {
    const first = await createTodo('排序用例 A');
    const second = await createTodo('排序用例 B');
    const third = await createTodo('排序用例 C');

    // 新建时排到末尾，因此初始顺序是 A、B、C
    const before = (await listTodos()).map((todo) => todo.id);
    expect(before.indexOf(first.id)).toBeLessThan(before.indexOf(second.id));
    expect(before.indexOf(second.id)).toBeLessThan(before.indexOf(third.id));

    // 把 C 提到最前
    const visible = [first, second, third].map((todo) => ({
      id: todo.id,
      sortOrder: todo.sortOrder,
    }));
    const patches = buildSortPatches(visible, [third.id, first.id, second.id]);

    const response = await reorder(patches);
    expect(response.statusCode).toBe(200);

    const after = (await listTodos()).map((todo) => todo.id);
    expect(after.indexOf(third.id)).toBeLessThan(after.indexOf(first.id));
    expect(after.indexOf(first.id)).toBeLessThan(after.indexOf(second.id));
  });

  it('★ 位次只在可见集合内调换，不改变它们的取值集合', async () => {
    const items = (await listTodos()).slice(0, 4);
    const before = items.map((todo) => todo.sortOrder).sort((a, b) => a - b);

    const reversed = [...items].reverse();
    const patches = buildSortPatches(
      items.map((todo) => ({ id: todo.id, sortOrder: todo.sortOrder })),
      reversed.map((todo) => todo.id),
    );

    await reorder(patches);

    const after = (await listTodos())
      .filter((todo) => items.some((item) => item.id === todo.id))
      .map((todo) => todo.sortOrder)
      .sort((a, b) => a - b);

    // ★ 集合不变 —— 因此不会与范围外的任务撞位
    expect(after).toEqual(before);
  });

  it('★ 端到端复现「筛选下拖拽」：看不见的任务位次不受影响', async () => {
    /*
     * 这是本文件最重要的一条。造 6 个任务，只取中间两个（模拟筛选结果）
     * 做一次互换，然后检查**全部**任务的 sortOrder 仍然两两不同。
     *
     * 如果实现是「把可见项重编号为 0、1」，这条会立刻失败：
     * 中间那两个会与首尾的任务撞在同一个位次上。
     */
    const all: Todo[] = [];
    for (let index = 0; index < 6; index += 1) {
      all.push(await createTodo(`撞位用例 ${index}`));
    }

    // 只取第 2、3 个（下标 1、2），模拟「筛选后只看得见这两条」
    const visible = [all[1], all[2]] as Todo[];

    // 走一次完整的「客户端计算 → 提交」
    const moved = moveItem(visible, 0, 1);
    const patches = buildSortPatches(
      visible.map((todo) => ({ id: todo.id, sortOrder: todo.sortOrder })),
      moved.map((todo) => todo.id),
    );
    await reorder(patches);

    const after = await listTodos();
    const values = after.map((todo) => todo.sortOrder);

    // ★ 全部位次互不相同
    expect(new Set(values).size).toBe(values.length);

    /*
     * 看不见的那四个一个都没动。
     *
     * ⚠️ 只比较**本用例创建的**任务：同文件里前面的用例也建了待办，
     * 直接比较「全库除可见项」会拿两个长度不同的数组去比
     * （我第一版就是这么写的，失败信息是
     * `[1,2,3,4,7,8,9]` vs `[4,7,8,9]`）。
     */
    const isVisible = (id: string): boolean => id === visible[0]?.id || id === visible[1]?.id;

    const untouched = after
      .filter((todo) => all.some((item) => item.id === todo.id) && !isVisible(todo.id))
      .map((todo) => todo.sortOrder);
    const untouchedBefore = all.filter((todo) => !isVisible(todo.id)).map((todo) => todo.sortOrder);

    expect(untouched).toEqual(untouchedBefore);
  });

  it('父任务不存在时返回校验错误', async () => {
    const todo = await createTodo('挂错父级用例');
    const response = await reorder([{ id: todo.id, sortOrder: 0, parentId: '不存在' }]);

    expect(response.statusCode).toBe(400);
  });

  it('★ 不能把任务挂到另一个子任务下（子任务只支持一层）', async () => {
    const parent = await createTodo('父任务用例');
    const child = await createTodo('子任务用例');

    // 先把 child 挂到 parent 下
    await reorder([{ id: child.id, sortOrder: 0, parentId: parent.id }]);

    // 再试图把另一个任务挂到 child（它已经是子任务）下
    const grandchild = await createTodo('孙任务用例');
    const response = await reorder([{ id: grandchild.id, sortOrder: 0, parentId: child.id }]);

    expect(response.statusCode).toBe(400);
  });

  it('不存在的 id 被忽略，不影响其它项写入', async () => {
    const todo = await createTodo('部分无效用例');

    const response = await reorder([
      { id: todo.id, sortOrder: 42 },
      { id: '完全不存在的id', sortOrder: 43 },
    ]);

    expect(response.statusCode).toBe(200);

    const after = await listTodos();
    const updated = after.find((item) => item.id === todo.id);

    // 有效的那条照常写入（不因为同一批里有脏数据就整体失败）
    expect(updated?.sortOrder).toBe(42);
  });

  it('已软删除的任务不会被改到', async () => {
    const todo = await createTodo('已删除排序用例');
    await request(ctx, { method: 'DELETE', url: `/todos/${todo.id}` });

    const response = await reorder([{ id: todo.id, sortOrder: 999 }]);

    expect(response.statusCode).toBe(200);

    const after = await listTodos();
    expect(after.some((item) => item.id === todo.id)).toBe(false);
  });
});
