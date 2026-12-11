import { describe, expect, it } from 'vitest';
import { filterPaletteEntries, groupPaletteEntries } from './palette';

const ENTRIES = [
  { key: 'dashboard', group: '跳转', title: '仪表盘', subtitle: '页面' },
  { key: 'theme', group: '操作', title: '切换主题', subtitle: '当前：浅色' },
  { key: 'notes', group: '跳转', title: '笔记文档', subtitle: '页面' },
];

describe('filterPaletteEntries', () => {
  it('空关键词返回全部条目', () => {
    expect(filterPaletteEntries(ENTRIES, '   ')).toEqual(ENTRIES);
  });

  it('按标题匹配', () => {
    expect(filterPaletteEntries(ENTRIES, '仪表')).toEqual([ENTRIES[0]]);
  });

  it('按副标题匹配', () => {
    expect(filterPaletteEntries(ENTRIES, '当前：浅色')).toEqual([ENTRIES[1]]);
  });

  it('按分组名匹配，且忽略大小写', () => {
    expect(
      filterPaletteEntries(
        [{ key: 'theme-en', group: '操作', title: 'Theme', subtitle: '当前：浅色' }],
        'theme',
      ),
    ).toHaveLength(1);
  });
});

describe('groupPaletteEntries', () => {
  it('按首次出现顺序分组，不重排组序', () => {
    const groups = groupPaletteEntries(ENTRIES);

    expect(groups.map((group) => group.label)).toEqual(['跳转', '操作']);
    expect(groups[0]?.items.map((item) => item.key)).toEqual(['dashboard', 'notes']);
    expect(groups[1]?.items.map((item) => item.key)).toEqual(['theme']);
  });

  it('空列表返回空分组', () => {
    expect(groupPaletteEntries([])).toEqual([]);
  });
});
