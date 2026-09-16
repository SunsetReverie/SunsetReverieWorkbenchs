import { describe, expect, it } from 'vitest';
import { filterTagCandidates, findTagByName, normalizeTagName, shouldOfferCreateTag } from '../src';

/**
 * 标签选择器的规则。
 *
 * 重点是**近重复**：服务端的唯一约束是精确匹配（区分大小写），
 * 因此「Work」与已存在的「work」能同时存在，而它们在界面上
 * 看起来一模一样。选择器的判定刻意比服务端更宽，把这些挡下来。
 */

/** 造一批标签（顺序即「使用次数倒序」，与接口返回一致） */
function tags(...names: string[]): Array<{ id: string; name: string }> {
  return names.map((name, index) => ({ id: `t${index}`, name }));
}

describe('normalizeTagName', () => {
  it('去掉首尾空白', () => {
    expect(normalizeTagName('  工作  ')).toBe('工作');
  });

  it('折叠大小写', () => {
    expect(normalizeTagName('Work')).toBe('work');
  });

  it('中文不受影响', () => {
    expect(normalizeTagName('实验工作台')).toBe('实验工作台');
  });

  it('纯空白归一化成空串', () => {
    expect(normalizeTagName('   ')).toBe('');
  });
});

describe('★ findTagByName', () => {
  const list = tags('工作', 'Reading', '实验工作台');

  it('精确命中', () => {
    expect(findTagByName(list, '工作')?.name).toBe('工作');
  });

  it('★ 忽略首尾空白地命中', () => {
    expect(findTagByName(list, '  工作 ')?.name).toBe('工作');
  });

  it('★ 忽略大小写地命中（否则会造出「看起来一样」的重复标签）', () => {
    expect(findTagByName(list, 'reading')?.name).toBe('Reading');
    expect(findTagByName(list, 'READING')?.name).toBe('Reading');
  });

  it('没命中时返回 null', () => {
    expect(findTagByName(list, '不存在')).toBeNull();
  });

  it('空输入返回 null（不该把空名字匹配到任何东西）', () => {
    expect(findTagByName(list, '')).toBeNull();
    expect(findTagByName(list, '   ')).toBeNull();
  });

  it('不匹配子串（「工作」不该命中「实验工作台」）', () => {
    expect(findTagByName(tags('实验工作台'), '工作')).toBeNull();
  });
});

describe('filterTagCandidates', () => {
  const list = tags('工作', '工作台', '阅work读', 'reading');

  it('空搜索词返回全部', () => {
    expect(filterTagCandidates({ tags: list, query: '' }).map((t) => t.name)).toEqual([
      '工作',
      '工作台',
      '阅work读',
      'reading',
    ]);
  });

  it('★ 已挂上的标签不出现在候选里', () => {
    const result = filterTagCandidates({ tags: list, query: '', excludeIds: ['t0', 't2'] });

    expect(result.map((t) => t.name)).toEqual(['工作台', 'reading']);
  });

  it('★ 前缀命中的排在包含命中之前', () => {
    // 「工作」「工作台」前缀命中；「阅work读」只是包含
    const result = filterTagCandidates({ tags: list, query: '工作' });

    expect(result.map((t) => t.name)).toEqual(['工作', '工作台']);
  });

  it('★ 前缀组内保持传入顺序（即使用次数倒序）', () => {
    const result = filterTagCandidates({ tags: tags('abc', 'abd', 'xabc'), query: 'ab' });

    // abc、abd 是前缀命中且保持原顺序；xabc 是包含命中排在后面
    expect(result.map((t) => t.name)).toEqual(['abc', 'abd', 'xabc']);
  });

  it('搜索词忽略大小写', () => {
    expect(filterTagCandidates({ tags: list, query: 'READ' }).map((t) => t.name)).toEqual([
      'reading',
    ]);
  });

  it('搜索词首尾空白被忽略', () => {
    expect(filterTagCandidates({ tags: list, query: '  reading  ' }).map((t) => t.name)).toEqual([
      'reading',
    ]);
  });

  it('没命中时返回空数组', () => {
    expect(filterTagCandidates({ tags: list, query: '不存在' })).toEqual([]);
  });

  it('不修改传入的数组', () => {
    const original = [...list];
    filterTagCandidates({ tags: list, query: '工作' });

    expect(list).toEqual(original);
  });
});

describe('★ shouldOfferCreateTag', () => {
  const list = tags('工作', 'Reading');

  it('输入了一个全新的名字 → 提供新建', () => {
    expect(shouldOfferCreateTag(list, '新标签')).toBe(true);
  });

  it('★ 大小写不同但视为同一个 → 不提供新建（服务端也不会报重名）', () => {
    /*
     * 这是本文件最要紧的一条。
     *
     * 服务端的唯一约束区分大小写，所以「WORK」与「work」在它眼里是
     * 两个不同的标签 —— 直接新建会**成功**，于是库里多出一个
     * 只在大小写上不同的标签，而界面上两者长得一模一样。
     */
    expect(shouldOfferCreateTag(list, 'reading')).toBe(false);
    expect(shouldOfferCreateTag(list, 'READING')).toBe(false);
  });

  it('★ 首尾空白不同但视为同一个 → 不提供新建', () => {
    expect(shouldOfferCreateTag(list, '  工作  ')).toBe(false);
  });

  it('空输入不提供新建（没有名字可建）', () => {
    expect(shouldOfferCreateTag(list, '')).toBe(false);
    expect(shouldOfferCreateTag(list, '   ')).toBe(false);
  });

  it('输入的只是已有标签的子串 → 仍然提供新建', () => {
    // 「工」不是任何已有标签，用户确实可能想建一个叫「工」的
    expect(shouldOfferCreateTag(tags('工作台'), '工')).toBe(true);
  });

  it('标签列表为空时任何非空输入都可新建', () => {
    expect(shouldOfferCreateTag([], '第一个标签')).toBe(true);
  });
});
