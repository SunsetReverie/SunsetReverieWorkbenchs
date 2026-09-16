import { describe, expect, it } from 'vitest';
import { backupIntervalMs, nextBackupAt, shouldAutoBackup } from './backup-policy';

/** 基准时刻 */
const NOW = new Date(2026, 8, 16, 10, 0, 0).getTime();
const DAY = 24 * 60 * 60 * 1000;

describe('backupIntervalMs · 频率换算', () => {
  it('daily = 1 天，weekly = 7 天', () => {
    expect(backupIntervalMs('daily')).toBe(DAY);
    expect(backupIntervalMs('weekly')).toBe(7 * DAY);
  });

  it('★ 未知频率按每天处理（宁可多备份，不要因为配置异常而永不备份）', () => {
    expect(backupIntervalMs('monthly')).toBe(DAY);
    expect(backupIntervalMs('')).toBe(DAY);
  });
});

describe('shouldAutoBackup · 是否该备份', () => {
  it('★ 关闭时一律不备份', () => {
    expect(
      shouldAutoBackup({ enabled: false, frequency: 'daily', lastBackupAt: null, now: NOW }),
    ).toBe(false);
    expect(
      shouldAutoBackup({
        enabled: false,
        frequency: 'daily',
        lastBackupAt: NOW - 100 * DAY,
        now: NOW,
      }),
    ).toBe(false);
  });

  it('★ 从未备份过 → 立刻做一份', () => {
    // 把 null 当成「刚备份过」会让新用户永远等不到第一份备份
    expect(
      shouldAutoBackup({ enabled: true, frequency: 'daily', lastBackupAt: null, now: NOW }),
    ).toBe(true);
  });

  it('未到间隔 → 不备份', () => {
    expect(
      shouldAutoBackup({
        enabled: true,
        frequency: 'daily',
        lastBackupAt: NOW - 12 * 60 * 60 * 1000,
        now: NOW,
      }),
    ).toBe(false);
  });

  it('★ 恰好到点 → 备份（边界含等于）', () => {
    expect(
      shouldAutoBackup({ enabled: true, frequency: 'daily', lastBackupAt: NOW - DAY, now: NOW }),
    ).toBe(true);
  });

  it('超过间隔 → 备份', () => {
    expect(
      shouldAutoBackup({
        enabled: true,
        frequency: 'daily',
        lastBackupAt: NOW - 2 * DAY,
        now: NOW,
      }),
    ).toBe(true);
  });

  it('★ 周频率不会在一天后触发', () => {
    expect(
      shouldAutoBackup({ enabled: true, frequency: 'weekly', lastBackupAt: NOW - DAY, now: NOW }),
    ).toBe(false);
    expect(
      shouldAutoBackup({
        enabled: true,
        frequency: 'weekly',
        lastBackupAt: NOW - 7 * DAY,
        now: NOW,
      }),
    ).toBe(true);
  });

  it('★ 系统时钟往回调时不会误判为「该备份了」', () => {
    // lastBackupAt 在未来（时钟被回调）→ 差值为负 → 不该触发
    expect(
      shouldAutoBackup({ enabled: true, frequency: 'daily', lastBackupAt: NOW + DAY, now: NOW }),
    ).toBe(false);
  });
});

describe('nextBackupAt · 下一次时间', () => {
  it('关闭时返回 null', () => {
    expect(
      nextBackupAt({ enabled: false, frequency: 'daily', lastBackupAt: NOW, now: NOW }),
    ).toBeNull();
  });

  it('从未备份过时返回当前时刻（随时可做）', () => {
    expect(nextBackupAt({ enabled: true, frequency: 'daily', lastBackupAt: null, now: NOW })).toBe(
      NOW,
    );
  });

  it('按上次备份时间 + 间隔推算', () => {
    expect(nextBackupAt({ enabled: true, frequency: 'daily', lastBackupAt: NOW, now: NOW })).toBe(
      NOW + DAY,
    );
    expect(nextBackupAt({ enabled: true, frequency: 'weekly', lastBackupAt: NOW, now: NOW })).toBe(
      NOW + 7 * DAY,
    );
  });

  it('★ 已经超期时返回的是过去的时间点（而不是 null）', () => {
    // 界面据此显示「即将执行」；返回 null 会让它显示成「未安排」，
    // 而那与事实相反 —— 它马上就会跑
    const next = nextBackupAt({
      enabled: true,
      frequency: 'daily',
      lastBackupAt: NOW - 3 * DAY,
      now: NOW,
    });
    expect(next).toBe(NOW - 2 * DAY);
    expect(next).not.toBeNull();
  });
});
