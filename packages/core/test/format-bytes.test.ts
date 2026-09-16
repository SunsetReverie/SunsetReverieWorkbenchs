import { describe, expect, it } from 'vitest';
import { formatBytes } from '../src';

describe('formatBytes · 字节格式化', () => {
  it('零与负数统一显示 0 B', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-100)).toBe('0 B');
  });

  it('非法值不产生 NaN', () => {
    // 这些数字来自 SQL 聚合，出问题时界面不该出现 NaN
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('0 B');
  });

  it('字节单位不显示小数', () => {
    expect(formatBytes(1)).toBe('1 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('按 1024 进制换算', () => {
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1 MB');
    expect(formatBytes(1024 * 1024 * 1024)).toBe('1 GB');
    expect(formatBytes(1024 ** 4)).toBe('1 TB');
  });

  it('整数不补 .0', () => {
    expect(formatBytes(2 * 1024 * 1024)).toBe('2 MB');
  });

  it('超出最大单位后仍以 TB 显示', () => {
    expect(formatBytes(1024 ** 5)).toBe('1024 TB');
  });

  it('可指定小数位', () => {
    expect(formatBytes(1587, 2)).toBe('1.55 KB');
    expect(formatBytes(1587, 0)).toBe('2 KB');
  });

  it('真实场景：附件大小', () => {
    expect(formatBytes(24.6 * 1024 * 1024)).toBe('24.6 MB');
    expect(formatBytes(178.2 * 1024 * 1024)).toBe('178.2 MB');
  });
});
