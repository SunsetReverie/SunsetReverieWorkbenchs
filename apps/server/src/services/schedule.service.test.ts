import type { ScheduleEntry, ScheduleType } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 日程的接口测试。
 *
 * 走完整 HTTP 管线（路由、鉴权、Zod 校验、序列化），重点盯住
 * 「本地日期 + HH:mm」的字段约定、`type` 的默认值与枚举校验，以及 PATCH 的局部更新语义。
 */
let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/**
 * 新建一条日程。
 *
 * @param payload 新建入参
 * @returns 创建出的日程
 */
async function createSchedule(payload: {
  title: string;
  date: string;
  startTime?: string | null;
  endTime?: string | null;
  note?: string;
  type?: ScheduleType;
}): Promise<ScheduleEntry> {
  return dataOf<ScheduleEntry>(await request(ctx, { method: 'POST', url: '/schedules', payload }));
}

describe('★ 日程 · 接口', () => {
  it('五个端点未登录一律 401', async () => {
    const calls: Array<{
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
      url: string;
      payload?: unknown;
    }> = [
      { method: 'GET', url: '/schedules' },
      { method: 'GET', url: '/schedules/not-logged-in' },
      { method: 'POST', url: '/schedules', payload: { title: '未登录', date: '2026-12-20' } },
      { method: 'PATCH', url: '/schedules/not-logged-in', payload: { title: '未登录' } },
      { method: 'DELETE', url: '/schedules/not-logged-in' },
    ];

    for (const call of calls) {
      const response = await request(ctx, { ...call, anonymous: true });
      expect(response.statusCode).toBe(401);
    }
  });

  it('创建（type=meeting）后按 id 读取，往返字段一致', async () => {
    const created = await createSchedule({
      title: '  周计划  ',
      date: '2026-12-21',
      startTime: '09:00',
      endTime: '10:30',
      note: '  别忘了带材料  ',
      type: 'meeting',
    });

    expect(created.id).toEqual(expect.any(String));
    expect(created.title).toBe('周计划');
    expect(created.note).toBe('别忘了带材料');
    expect(created.type).toBe('meeting');

    const fetched = dataOf<ScheduleEntry>(
      await request(ctx, { method: 'GET', url: `/schedules/${created.id}` }),
    );
    expect(fetched).toEqual(created);
    expect(fetched.type).toBe('meeting');
  });

  it('不传 type 时默认为 other', async () => {
    const created = await createSchedule({ title: '默认类型', date: '2026-12-20' });
    expect(created.type).toBe('other');

    const fetched = dataOf<ScheduleEntry>(
      await request(ctx, { method: 'GET', url: `/schedules/${created.id}` }),
    );
    expect(fetched.type).toBe('other');
  });

  it('PATCH 只改提交的字段，其余原样保留', async () => {
    const created = await createSchedule({
      title: '局部更新用例',
      date: '2026-12-22',
      startTime: '14:00',
      endTime: '15:00',
      note: '原备注',
    });

    const updated = dataOf<ScheduleEntry>(
      await request(ctx, {
        method: 'PATCH',
        url: `/schedules/${created.id}`,
        payload: { note: '  新备注  ' },
      }),
    );

    expect(updated).toMatchObject({
      id: created.id,
      title: created.title,
      date: created.date,
      startTime: created.startTime,
      endTime: created.endTime,
      note: '新备注',
      type: created.type,
      createdAt: created.createdAt,
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);

    // 显式传 null 才清空时刻，未提交字段仍保留
    const allDay = dataOf<ScheduleEntry>(
      await request(ctx, {
        method: 'PATCH',
        url: `/schedules/${created.id}`,
        payload: { startTime: null, endTime: null },
      }),
    );
    expect(allDay.startTime).toBeNull();
    expect(allDay.endTime).toBeNull();
    expect(allDay.title).toBe(created.title);
    expect(allDay.note).toBe('新备注');
    expect(allDay.type).toBe(created.type);
  });

  it('PATCH 只改 type 不影响其他字段', async () => {
    const created = await createSchedule({
      title: '改类型用例',
      date: '2026-12-22',
      startTime: '14:00',
      endTime: '15:00',
      note: '原备注',
      type: 'work',
    });

    const updated = dataOf<ScheduleEntry>(
      await request(ctx, {
        method: 'PATCH',
        url: `/schedules/${created.id}`,
        payload: { type: 'personal' },
      }),
    );

    expect(updated).toMatchObject({
      id: created.id,
      title: created.title,
      type: 'personal',
      date: created.date,
      startTime: created.startTime,
      endTime: created.endTime,
      note: created.note,
      createdAt: created.createdAt,
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(created.updatedAt);

    // 库里读回的也应是新类型
    const fetched = dataOf<ScheduleEntry>(
      await request(ctx, { method: 'GET', url: `/schedules/${created.id}` }),
    );
    expect(fetched.type).toBe('personal');
  });

  it('DELETE 后按 id 读取返回 404', async () => {
    const created = await createSchedule({ title: '待删除', date: '2026-12-23' });

    const deleted = dataOf<{ id: string }>(
      await request(ctx, { method: 'DELETE', url: `/schedules/${created.id}` }),
    );
    expect(deleted.id).toBe(created.id);

    const response = await request(ctx, {
      method: 'GET',
      url: `/schedules/${created.id}`,
    });
    expect(response.statusCode).toBe(404);
  });

  it('列表按日期倒序（同一天按开始时刻升序），支持 from/to/limit', async () => {
    const late = await createSchedule({
      title: '下午',
      date: '2026-12-25',
      startTime: '15:00',
    });
    const early = await createSchedule({
      title: '上午',
      date: '2026-12-25',
      startTime: '08:00',
    });
    const later = await createSchedule({
      title: '后一天',
      date: '2026-12-26',
      startTime: '09:00',
    });
    const earlier = await createSchedule({ title: '前一天', date: '2026-12-24' });

    const all = dataOf<ScheduleEntry[]>(
      await request(ctx, {
        method: 'GET',
        url: '/schedules?from=2026-12-24&to=2026-12-26&limit=100',
      }),
    );
    expect(all.map((entry) => entry.id)).toEqual([later.id, early.id, late.id, earlier.id]);

    const firstOnly = dataOf<ScheduleEntry[]>(
      await request(ctx, {
        method: 'GET',
        url: '/schedules?from=2026-12-25&to=2026-12-25&limit=1',
      }),
    );
    expect(firstOnly.map((entry) => entry.id)).toEqual([early.id]);
  });

  it('非法日期、非法时刻、结束不晚于开始、非法 id 参数返回 400', async () => {
    for (const url of [
      '/schedules?from=2026-02-30', // 格式对但日期不存在
      '/schedules?from=2026-12-32', // 格式本身不合法
      '/schedules?from=2026-12-27&to=2026-12-26', // 起始晚于结束
    ]) {
      const response = await request(ctx, { method: 'GET', url });
      expect(response.statusCode).toBe(400);
    }

    const badTime = await request(ctx, {
      method: 'POST',
      url: '/schedules',
      payload: { title: '非法时刻', date: '2026-12-27', startTime: '24:00' },
    });
    expect(badTime.statusCode).toBe(400);

    const missingStart = await request(ctx, {
      method: 'POST',
      url: '/schedules',
      payload: { title: '有结束无开始', date: '2026-12-27', endTime: '18:00' },
    });
    expect(missingStart.statusCode).toBe(400);

    for (const [startTime, endTime] of [
      ['10:00', '09:00'],
      ['10:00', '10:00'],
    ]) {
      const response = await request(ctx, {
        method: 'POST',
        url: '/schedules',
        payload: { title: '时间窗非法', date: '2026-12-27', startTime, endTime },
      });
      expect(response.statusCode).toBe(400);
    }

    // id 要求非空字符串；尾斜杠会匹配 :id 但得到空串，应被参数校验拦下
    for (const call of [
      { method: 'GET' as const, url: '/schedules/' },
      { method: 'PATCH' as const, url: '/schedules/', payload: { title: 'x' } },
      { method: 'DELETE' as const, url: '/schedules/' },
    ]) {
      const response = await request(ctx, call);
      expect(response.statusCode).toBe(400);
    }
  });

  it('非法 type（新增或更新）返回 400', async () => {
    const badCreate = await request(ctx, {
      method: 'POST',
      url: '/schedules',
      payload: { title: '非法类型', date: '2026-12-27', type: 'holiday' },
    });
    expect(badCreate.statusCode).toBe(400);

    const created = await createSchedule({ title: '类型校验', date: '2026-12-27' });
    const badUpdate = await request(ctx, {
      method: 'PATCH',
      url: `/schedules/${created.id}`,
      payload: { type: 'holiday' },
    });
    expect(badUpdate.statusCode).toBe(400);

    // 被拒绝的更新不能改掉原记录
    const fetched = dataOf<ScheduleEntry>(
      await request(ctx, { method: 'GET', url: `/schedules/${created.id}` }),
    );
    expect(fetched.type).toBe('other');
  });
});
