/**
 * core 的日程模块只管「本地时刻与时间窗」这类纯函数规则。
 *
 * `type`（日程类型）的枚举、文案、校验都归 `@workbench/shared` 与服务层管，
 * 本文件刻意不引用任何类型常量，确保 core 侧测试不依赖新增类型。
 */
import { describe, expect, it } from 'vitest';
import { compareLocalTimes, isValidLocalTime, validateScheduleWindow } from '../src';

describe('isValidLocalTime · 本地时刻格式', () => {
  it('接受 00:00 ~ 23:59 的补零 HH:mm', () => {
    expect(isValidLocalTime('00:00')).toBe(true);
    expect(isValidLocalTime('09:00')).toBe(true);
    expect(isValidLocalTime('18:30')).toBe(true);
    expect(isValidLocalTime('23:59')).toBe(true);
  });

  it('拒绝越界小时、越界分钟与未补零的写法', () => {
    expect(isValidLocalTime('24:00')).toBe(false);
    expect(isValidLocalTime('18:60')).toBe(false);
    expect(isValidLocalTime('9:00')).toBe(false);
    expect(isValidLocalTime('')).toBe(false);
    expect(isValidLocalTime('09:0')).toBe(false);
    expect(isValidLocalTime('09:00:00')).toBe(false);
  });
});

describe('compareLocalTimes · 时刻比较', () => {
  it('早于 / 相同 / 晚于分别返回负数 / 0 / 正数', () => {
    expect(compareLocalTimes('09:00', '18:30')).toBeLessThan(0);
    expect(compareLocalTimes('09:00', '09:00')).toBe(0);
    expect(compareLocalTimes('18:30', '09:00')).toBeGreaterThan(0);
  });

  it('按 24 小时制比较，不按字符串长度猜', () => {
    expect(compareLocalTimes('09:30', '10:00')).toBeLessThan(0);
    expect(compareLocalTimes('23:00', '00:30')).toBeGreaterThan(0);
  });
});

describe('validateScheduleWindow · 日程时间窗', () => {
  it('两者都是 null 的全天日程合法', () => {
    expect(validateScheduleWindow(null, null)).toBe(true);
  });

  it('只有开始时刻（没有结束）合法', () => {
    expect(validateScheduleWindow('09:00', null)).toBe(true);
  });

  it('开始早于结束合法', () => {
    expect(validateScheduleWindow('09:00', '18:30')).toBe(true);
  });

  it('有结束却没有开始非法', () => {
    expect(validateScheduleWindow(null, '18:00')).toBe(false);
  });

  it('结束等于或早于开始非法', () => {
    expect(validateScheduleWindow('10:00', '10:00')).toBe(false);
    expect(validateScheduleWindow('10:00', '09:00')).toBe(false);
  });

  it('任一侧时刻格式非法则不合法', () => {
    expect(validateScheduleWindow('24:00', null)).toBe(false);
    expect(validateScheduleWindow('09:00', '18:60')).toBe(false);
    expect(validateScheduleWindow('9:00', '18:00')).toBe(false);
  });
});
