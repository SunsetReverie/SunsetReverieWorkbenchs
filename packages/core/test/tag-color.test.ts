import { describe, expect, it } from 'vitest';
import { TAG_COLORS } from '@workbench/shared';
import { pickTagColor, resolveTagColor } from '../src/tag/color';

describe('pickTagColor', () => {
  it('同名永远同色（颜色是空间记忆，不能每次刷新都变）', () => {
    expect(pickTagColor('设计')).toBe(pickTagColor('设计'));
  });

  it('大小写与首尾空白不影响取色（与标签匹配的归一化口径一致）', () => {
    expect(pickTagColor('Work')).toBe(pickTagColor(' work '));
  });

  it('结果落在预置色板内', () => {
    for (const name of ['设计', '灵感', '技术', '调研', '工作', '生活', '随想', '杂项']) {
      expect(TAG_COLORS).toContain(pickTagColor(name));
    }
  });

  it('不同名称能散开到多种颜色（哈希分布不至于全挤在一档）', () => {
    const colors = new Set<string>();
    for (let i = 0; i < 60; i += 1) colors.add(pickTagColor(`标签-${i}`));
    expect(colors.size).toBeGreaterThan(3);
  });
});

describe('resolveTagColor', () => {
  it('显式色优先', () => {
    expect(resolveTagColor({ name: '设计', color: 'pink' })).toBe('pink');
  });

  it('无色时按名称哈希兜底（存量数据也着色）', () => {
    expect(resolveTagColor({ name: '设计', color: null })).toBe(pickTagColor('设计'));
  });

  it('非法的显式色走哈希兜底（不渲染出没有样式的 tone）', () => {
    expect(resolveTagColor({ name: '设计', color: 'yellow' })).toBe(pickTagColor('设计'));
  });
});
