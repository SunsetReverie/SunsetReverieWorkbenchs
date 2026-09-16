import { NOTIFICATION_TYPES, type NotificationType } from '@workbench/shared';
import { describe, expect, it } from 'vitest';
import {
  buildNotificationOverview,
  groupNotificationsByDay,
  notificationDayKey,
  notificationTimeLabel,
  notificationTypesOfGroup,
} from '../src';
import { DAY_MS, startOfLocalDay } from '../src/time';

/**
 * 通知分组与未读概览。
 *
 * 重点是**本地日的边界**：按 UTC 切日期时，
 * 晚上 8 点之后产生的通知会显示成「昨天」，
 * 而这个错误只在特定时区与时间段出现。
 */

/** 固定的「现在」：2026-09-16（周三）14:30 */
const NOW = new Date(2026, 8, 16, 14, 30, 0).getTime();

/**
 * 造一条通知。
 *
 * @param createdAt 时间
 * @param isRead 是否已读
 * @param type 类型
 * @returns 通知
 */
function item(
  createdAt: number,
  isRead = false,
  type: NotificationType = 'system',
): { id: string; type: NotificationType; createdAt: number; isRead: boolean } {
  return { id: `n${createdAt}-${type}`, type, createdAt, isRead };
}

const TODAY_START = startOfLocalDay(NOW);

describe('按天分组的边界', () => {
  it('今天 / 昨天 / 更早', () => {
    expect(notificationDayKey(TODAY_START, NOW)).toBe('today');
    expect(notificationDayKey(NOW, NOW)).toBe('today');
    expect(notificationDayKey(TODAY_START - 1, NOW)).toBe('yesterday');
    expect(notificationDayKey(TODAY_START - DAY_MS, NOW)).toBe('yesterday');
    expect(notificationDayKey(TODAY_START - DAY_MS - 1, NOW)).toBe('earlier');
  });

  it('★ 用本地日切分，不是 UTC（否则晚间通知会显示成「昨天」）', () => {
    // 本地当天 23:30：在 UTC 下可能已经跨日
    const lateNight = TODAY_START + 23.5 * 3600 * 1000;

    expect(notificationDayKey(lateNight, NOW)).toBe('today');
  });

  it('今天刚开始的那一秒属于今天', () => {
    expect(notificationDayKey(TODAY_START, NOW)).toBe('today');
  });
});

describe('时间文案', () => {
  it('今天与昨天显示时刻', () => {
    const morning = TODAY_START + 9 * 3600 * 1000;
    expect(notificationTimeLabel(morning, NOW)).toBe('09:00');

    const yesterday = TODAY_START - DAY_MS + 18.5 * 3600 * 1000;
    expect(notificationTimeLabel(yesterday, NOW)).toBe('18:30');
  });

  it('★ 更早的显示日期（那天的几点已经不重要了）', () => {
    const older = TODAY_START - 3 * DAY_MS + 10 * 3600 * 1000;
    expect(notificationTimeLabel(older, NOW)).toBe('09-13');
  });
});

describe('按天分组', () => {
  it('只返回非空分组，顺序固定', () => {
    const groups = groupNotificationsByDay(
      [item(NOW), item(TODAY_START - DAY_MS + 1000), item(TODAY_START - 5 * DAY_MS)],
      NOW,
    );

    expect(groups.map((group) => group.key)).toEqual(['today', 'yesterday', 'earlier']);
    expect(groups.map((group) => group.label)).toEqual(['今天', '昨天', '更早']);
  });

  it('没有「更早」的条目时，不出现这个标题', () => {
    const groups = groupNotificationsByDay([item(NOW)], NOW);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.key).toBe('today');
  });

  it('★ 保持传入顺序，不做二次排序（排序只有一个实现点）', () => {
    const first = item(NOW - 1000);
    const second = item(NOW - 2000);
    const groups = groupNotificationsByDay([first, second], NOW);

    expect(groups[0]?.items.map((entry) => entry.id)).toEqual([first.id, second.id]);
  });

  it('空列表返回空数组', () => {
    expect(groupNotificationsByDay([], NOW)).toEqual([]);
  });
});

describe('未读概览', () => {
  it('统计总量、未读数与近 7 天条数', () => {
    const overview = buildNotificationOverview(
      [
        item(NOW, false, 'todo_due'),
        item(NOW - 1000, true, 'system'),
        item(NOW - 3 * DAY_MS, false, 'pomodoro_end'),
        // 8 天前：不属于「近 7 天」
        item(TODAY_START - 8 * DAY_MS, false, 'system'),
      ],
      { now: NOW },
    );

    expect(overview.total).toBe(4);
    expect(overview.unread).toBe(3);
    // ★ 已读的也算进「近 7 天共几条」——那是总量统计，不是未读统计
    expect(overview.recentTotal).toBe(3);
  });

  it('★ 分组未读数只含 > 0 的分组，顺序固定', () => {
    const overview = buildNotificationOverview(
      [
        item(NOW, false, 'todo_overdue'),
        item(NOW - 1000, false, 'todo_due'),
        item(NOW - 2000, false, 'backup'),
      ],
      { now: NOW },
    );

    expect(overview.groups).toEqual([
      { group: 'todo', total: 2, unread: 2 },
      { group: 'system', total: 1, unread: 1 },
    ]);
  });

  it('已读条目不计入未读，但仍计入总量与分组总量', () => {
    const overview = buildNotificationOverview([item(NOW, true, 'system')], { now: NOW });

    expect(overview.unread).toBe(0);
    expect(overview.total).toBe(1);
    // ★ 分组要留下来（total=1, unread=0）：页签上仍要显示「系统 1」，
    // 若因为「未读为 0」就丢掉分组，那个页签会整个消失
    expect(overview.groups).toEqual([{ group: 'system', total: 1, unread: 0 }]);
  });

  it('空列表不抛错', () => {
    const overview = buildNotificationOverview([], { now: NOW });

    expect(overview).toEqual({ total: 0, unread: 0, recentTotal: 0, groups: [] });
  });
});

describe('分组与类型的反向映射', () => {
  it('待办分组包含两种待办类型', () => {
    expect(notificationTypesOfGroup('todo')).toEqual(['todo_due', 'todo_overdue']);
  });

  it('★ 每个类型都归属于恰好一个分组（新增类型时不会漏掉筛选）', () => {
    const covered = [
      ...notificationTypesOfGroup('todo'),
      ...notificationTypesOfGroup('pomodoro'),
      ...notificationTypesOfGroup('system'),
    ];

    // 反向映射必须覆盖全部类型，且不重复 ——
    // 漏一个的症状是「这条通知在任何页签下都看不见」
    expect([...covered].sort()).toEqual([...NOTIFICATION_TYPES].sort());
    expect(new Set(covered).size).toBe(covered.length);
  });

  it('系统分组包含备份与系统消息', () => {
    expect(notificationTypesOfGroup('system')).toEqual(['backup', 'system']);
  });
});
