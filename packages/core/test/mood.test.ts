import { describe, expect, it } from 'vitest';
import { compareLocalDates, formatLocalDate, isValidLocalDate } from '../src/mood/date';

describe('心情记录的本地日期', () => {
  it('按本地时区格式化，不用 UTC 日期', () => {
    // 2026-12-10 00:30 在 UTC+8 仍是 12 月 10 日，UTC 会算成 12 月 9 日
    const date = new Date(2026, 11, 10, 0, 30, 0);
    expect(formatLocalDate(date)).toBe('2026-12-10');
  });

  it('拒绝格式正确但日期不存在的值', () => {
    expect(isValidLocalDate('2026-12-10')).toBe(true);
    expect(isValidLocalDate('2026-02-30')).toBe(false);
    expect(isValidLocalDate('2026-13-01')).toBe(false);
    expect(isValidLocalDate('2026-1-01')).toBe(false);
  });

  it('日期键字典序即时间序', () => {
    expect(compareLocalDates('2026-12-09', '2026-12-10')).toBeLessThan(0);
    expect(compareLocalDates('2026-12-10', '2026-12-10')).toBe(0);
    expect(compareLocalDates('2026-12-11', '2026-12-10')).toBeGreaterThan(0);
  });
});
