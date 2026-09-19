import type { Notification, NotificationSummary, Paginated, Todo } from '@workbench/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';
import {
  clearAll,
  getSummary,
  getUnreadCount,
  scanTodoDue,
  scanTodoOverdue,
} from './notification.service';

/**
 * 通知中心的集成测试。
 *
 * 最要紧的是**幂等去重**：扫描每 5 分钟跑一次，而「10 分钟内到期」
 * 这个窗口会连续命中同一个任务好几个扫描周期。不去重的话，
 * 一个任务会被提醒 2~3 次 —— 而这在手工点一遍的验收里看不出来
 * （手工测试通常只跑一次扫描）。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 造一个待办。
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
 * 删掉全部待办。
 *
 * ⚠️ 扫描是**对全库生效**的（「有哪些任务逾期」本来就是一个全局问题），
 * 因此每个扫描用例都必须从干净状态出发。我第一版没做这件事，
 * 于是前一个用例造出的逾期任务让后一个用例的
 * 「没有逾期任务时不产生汇总」直接失败 —— 而且症状具有误导性：
 * 看起来像去重失效，实际是上一个用例的数据还在。
 */
async function clearTodos(): Promise<void> {
  const page = dataOf<Paginated<Todo>>(
    await request(ctx, { method: 'GET', url: '/todos?pageSize=100' }),
  );

  for (const todo of page.list) {
    await request(ctx, { method: 'DELETE', url: `/todos/${todo.id}` });
  }
}

describe('★ 通知中心 · 接口', () => {
  it('八个端点未登录一律 401', async () => {
    /*
     * ⚠️ POST 必须带上**合法**的 body。
     *
     * Fastify 的管线是「schema 校验 → preHandler 鉴权」，因此 body 不合法时
     * 会先返回 400 校验失败，根本走不到鉴权 —— 那样这个用例就会
     * 因为一个与鉴权无关的原因失败，掩盖掉真正要验证的东西。
     * 带上合法 body，401 才确实来自鉴权。
     */
    const calls = [
      { method: 'GET' as const, url: '/notifications' },
      { method: 'GET' as const, url: '/notifications/unread-count' },
      { method: 'GET' as const, url: '/notifications/summary' },
      {
        method: 'POST' as const,
        url: '/notifications',
        payload: { type: 'system', title: '未登录用例' },
      },
      { method: 'POST' as const, url: '/notifications/read-all' },
      { method: 'PATCH' as const, url: '/notifications/n1/read' },
      { method: 'DELETE' as const, url: '/notifications/n1' },
      { method: 'DELETE' as const, url: '/notifications' },
    ];

    for (const call of calls) {
      const response = await request(ctx, { ...call, anonymous: true });
      expect(response.statusCode, `${call.method} ${call.url} 应当要求登录`).toBe(401);
    }
  });

  it('新建 → 列表 → 已读 → 删除的完整链路', async () => {
    const created = dataOf<Notification>(
      await request(ctx, {
        method: 'POST',
        url: '/notifications',
        payload: { type: 'pomodoro_end', title: '第 3 个番茄完成' },
      }),
    );

    expect(created.isRead).toBe(false);
    expect(created.type).toBe('pomodoro_end');

    const before = getUnreadCount();
    expect(before).toBeGreaterThan(0);

    // 单条已读
    await request(ctx, { method: 'PATCH', url: `/notifications/${created.id}/read` });
    expect(getUnreadCount()).toBe(before - 1);

    // 重复标记不报错（用户双击是正常操作）
    const again = await request(ctx, {
      method: 'PATCH',
      url: `/notifications/${created.id}/read`,
    });
    expect(again.statusCode).toBe(200);
    expect(getUnreadCount()).toBe(before - 1);

    // 删除
    await request(ctx, { method: 'DELETE', url: `/notifications/${created.id}` });
    const missing = await request(ctx, { method: 'DELETE', url: `/notifications/${created.id}` });
    expect(missing.statusCode).toBe(404);
  });

  it('不存在的 id 标已读返回 404', async () => {
    const response = await request(ctx, {
      method: 'PATCH',
      url: '/notifications/不存在的id/read',
    });

    expect(response.statusCode).toBe(404);
  });

  it('按分组筛选：待办页签不混入系统通知', async () => {
    await request(ctx, {
      method: 'POST',
      url: '/notifications',
      payload: { type: 'backup', title: '自动备份已完成' },
    });
    await request(ctx, {
      method: 'POST',
      url: '/notifications',
      payload: { type: 'todo_due', title: '某任务即将到期' },
    });

    const todoGroup = dataOf<{ list: Notification[] }>(
      await request(ctx, { method: 'GET', url: '/notifications?group=todo' }),
    );

    expect(todoGroup.list.length).toBeGreaterThan(0);
    // 「待办」分组下只应有待办类的两种类型
    for (const item of todoGroup.list) {
      expect(['todo_due', 'todo_overdue']).toContain(item.type);
    }
  });

  it('未读概览只列出有未读的分组', async () => {
    const summary = dataOf<NotificationSummary>(
      await request(ctx, { method: 'GET', url: '/notifications/summary' }),
    );

    for (const group of summary.groups) expect(group.unread).toBeGreaterThan(0);
    expect(summary.total).toBeGreaterThan(0);
  });
});

describe('★ 通知中心 · 幂等去重', () => {
  // 每个用例都从「没有任何待办、没有任何通知」出发
  beforeEach(async () => {
    clearAll();
    await clearTodos();
  });

  it('★ 同一天内重复扫描「即将到期」，同一个任务只产生一条', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    // 5 分钟后到期，落在默认 10 分钟的提前窗口里
    await createTodo('幂等用例：写周报', now + 5 * 60 * 1000);

    const first = scanTodoDue(now);
    expect(first).toBe(1);

    // ★ 同一个 now 再扫一次（模拟 5 分钟后的扫描周期，窗口仍然命中）
    const second = scanTodoDue(now);
    expect(second, '第二次扫描不该再产生一条').toBe(0);

    const list = dataOf<{ list: Notification[] }>(
      await request(ctx, { method: 'GET', url: '/notifications?type=todo_due' }),
    );
    expect(list.list).toHaveLength(1);
  });

  /*
   * 逾期按「本地日」判定（截止日早于今天才算逾期，与 core 的 resolveDueState 同口径），
   * 因此逾期用例的造数必须**跨过本地日界** —— 用 26 小时前而不是 1 小时前。
   * 「昨天 13:00 截止、今天 14:00 扫描」这种 -1h 数据在新口径下根本不算逾期。
   */

  it('★ 逾期汇总合并为一条，而不是每个任务一条', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();

    // 三个已逾期的任务（26 小时前 = 前一天 12:00）
    for (const title of ['逾期 A', '逾期 B', '逾期 C']) {
      await createTodo(title, now - 26 * 60 * 60 * 1000);
    }

    const created = scanTodoOverdue(now);
    expect(created).toBe(1);

    const list = dataOf<{ list: Notification[] }>(
      await request(ctx, { method: 'GET', url: '/notifications?type=todo_overdue' }),
    );

    // ★ 一条，而不是三条
    expect(list.list).toHaveLength(1);
    expect(list.list[0]?.title).toContain('3 个任务已逾期');
    // 正文里能看到具体是哪些（但不会长到刷屏）
    expect(list.list[0]?.body).toContain('逾期 A');
    // 汇总不带 relatedId：点击它不该跳到某一个具体任务
    expect(list.list[0]?.relatedId).toBeNull();
  });

  it('★ 逾期汇总同一天也只产生一条（related_id 为空的去重分支）', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    await createTodo('逾期去重用例', now - 26 * 60 * 60 * 1000);

    expect(scanTodoOverdue(now)).toBe(1);
    // ★ 这一条尤其关键：SQL 里 `related_id = NULL` 永远不成立，
    // 实现若漏掉 IS NULL 分支，去重会**完全失效**且不报任何错
    expect(scanTodoOverdue(now)).toBe(0);
  });

  it('已完成的待办不产生任何提醒', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    const todo = await createTodo('已完成的任务', now - 26 * 60 * 60 * 1000);
    await request(ctx, { method: 'POST', url: `/todos/${todo.id}/toggle` });

    expect(scanTodoOverdue(now)).toBe(0);
    expect(scanTodoDue(now)).toBe(0);
  });

  it('没有逾期任务时不产生汇总（不能产生一条空通知）', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    expect(scanTodoOverdue(now)).toBe(0);
  });

  it('早于汇总时刻不产生逾期汇总（半夜不弹通知）', async () => {
    const earlyMorning = new Date(2026, 8, 16, 3, 0, 0).getTime();
    // 前一天 01:00 —— 确实逾期，返回 0 的原因只能是 DIGEST_HOUR 拦截
    await createTodo('凌晨用例', earlyMorning - 26 * 60 * 60 * 1000);

    expect(scanTodoOverdue(earlyMorning)).toBe(0);
  });

  it('★ 汇总去重按「本地日」切分：跨一天后可以再产生一条', async () => {
    const day1 = new Date(2026, 8, 16, 14, 0, 0).getTime();
    const day2 = new Date(2026, 8, 17, 14, 0, 0).getTime();
    await createTodo('跨天用例', day1 - 26 * 60 * 60 * 1000);

    expect(scanTodoOverdue(day1)).toBe(1);
    // 第二天应当可以再汇总一条 —— 否则「每日一次」会变成「只此一次」
    expect(scanTodoOverdue(day2)).toBe(1);
  });

  it('提前 0 分钟时不产生「即将到期」（由逾期汇总兜底，不重复提醒）', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    await createTodo('不提前用例', now + 5 * 60 * 1000);

    // 直接把设置改掉（设置是全局的，测试里改完要还原）
    await request(ctx, {
      method: 'PATCH',
      url: '/settings',
      payload: { 'notify.aheadMinutes': 0 },
    });

    expect(scanTodoDue(now)).toBe(0);

    await request(ctx, {
      method: 'PATCH',
      url: '/settings',
      payload: { 'notify.aheadMinutes': 10 },
    });
  });
});

describe('★ 通知中心 · 清空', () => {
  beforeEach(async () => {
    clearAll();
    await clearTodos();
  });

  it('清空全部后未读数为 0，且不影响再次产生', async () => {
    const now = new Date(2026, 8, 16, 14, 0, 0).getTime();
    await createTodo('清空用例', now - 26 * 60 * 60 * 1000);
    scanTodoOverdue(now);

    const cleared = dataOf<{ affected: number }>(
      await request(ctx, { method: 'DELETE', url: '/notifications' }),
    );

    expect(cleared.affected).toBeGreaterThan(0);
    expect(getUnreadCount()).toBe(0);

    const summary = getSummary();
    expect(summary.total).toBe(0);
    expect(summary.unread).toBe(0);
  });
});
