import { describe, expect, it } from 'vitest';
import { buildSortPatches, isReorderEffective, moveItem, toMoveTarget } from '../src';

/**
 * 拖拽排序的纯函数。
 *
 * 核心是**撞位**：待办列表始终是筛选 + 分页的，把可见项重编号为
 * 0..n-1 会让它们与看不见的任务落在同一个 `sortOrder` 上，
 * 而撞位的后果不是报错，是**排序变得不确定**（刷新一次换一种乱法）。
 */

/** 造一批带排序位的项 */
function items(values: number[]): Array<{ id: string; sortOrder: number }> {
  return values.map((value) => ({ id: `t${value}`, sortOrder: value }));
}

describe('moveItem', () => {
  const list = ['a', 'b', 'c', 'd'];

  it('往后移动：中间的元素依次让位', () => {
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('往前移动', () => {
    expect(moveItem(list, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('移到末尾', () => {
    expect(moveItem(list, 0, 3)).toEqual(['b', 'c', 'd', 'a']);
  });

  it('移到开头', () => {
    expect(moveItem(list, 2, 0)).toEqual(['c', 'a', 'b', 'd']);
  });

  it('原地不动', () => {
    expect(moveItem(list, 1, 1)).toEqual(list);
  });

  it('★ 不修改原数组（列表是 store 的状态，就地改会绕过响应式）', () => {
    const original = [...list];
    moveItem(list, 0, 3);

    expect(list).toEqual(original);
  });

  it('越界的目标被夹到合法范围（拖到列表外落到首尾，而不是丢弃操作）', () => {
    expect(moveItem(list, 0, 99)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveItem(list, 3, -5)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('越界的来源原样返回', () => {
    expect(moveItem(list, -1, 2)).toEqual(list);
    expect(moveItem(list, 9, 0)).toEqual(list);
  });

  it('空数组不抛错', () => {
    expect(moveItem([], 0, 0)).toEqual([]);
  });
});

describe('★ buildSortPatches', () => {
  it('拖到后面：位次按新顺序重新分配', () => {
    const visible = items([2, 4, 7]);
    const patches = buildSortPatches(visible, ['t4', 't7', 't2']);

    expect(patches).toEqual([
      { id: 't4', sortOrder: 2 },
      { id: 't7', sortOrder: 4 },
      { id: 't2', sortOrder: 7 },
    ]);
  });

  it('★ 位次集合不变 —— 这是不撞位的关键', () => {
    const visible = items([2, 4, 7]);
    const before = visible.map((item) => item.sortOrder).sort((a, b) => a - b);
    const after = buildSortPatches(visible, ['t7', 't2', 't4'])
      .map((patch) => patch.sortOrder)
      .sort((a, b) => a - b);

    expect(after).toEqual(before);
  });

  it('★ 与看不见的任务不撞位（模拟筛选场景）', () => {
    /*
     * 库里 6 个顶层任务，sortOrder 1..6；
     * 筛选后只显示 2 号与 5 号两条。
     */
    const all = items([1, 2, 3, 4, 5, 6]);
    const visible = [all[1], all[4]] as Array<{ id: string; sortOrder: number }>;

    const patches = buildSortPatches(visible, ['t5', 't2']);
    const patched = new Map(patches.map((patch) => [patch.id, patch.sortOrder]));

    // 可见的两条互换位次
    expect(patched.get('t2')).toBe(5);
    expect(patched.get('t5')).toBe(2);

    // ★ 看不见的四条一个都没被动到，因此不会出现两条任务共用一个位次
    const invisibleValues = all
      .filter((item) => item.id !== 't2' && item.id !== 't5')
      .map((item) => item.sortOrder);
    expect(invisibleValues).toEqual([1, 3, 4, 6]);

    // 全部 6 个位次仍然互不相同
    const merged = [...invisibleValues, patched.get('t2') as number, patched.get('t5') as number];
    expect(new Set(merged).size).toBe(6);
  });

  it('顺序不变时得到的是同一套位次（幂等）', () => {
    const visible = items([3, 8, 12]);

    expect(buildSortPatches(visible, ['t3', 't8', 't12'])).toEqual([
      { id: 't3', sortOrder: 3 },
      { id: 't8', sortOrder: 8 },
      { id: 't12', sortOrder: 12 },
    ]);
  });

  it('★ 不是完整排列时退化为空操作（而不是含糊地补位）', () => {
    const visible = items([1, 2, 3]);

    // 少一个 id
    expect(buildSortPatches(visible, ['t1', 't2'])).toEqual([
      { id: 't1', sortOrder: 1 },
      { id: 't2', sortOrder: 2 },
      { id: 't3', sortOrder: 3 },
    ]);

    // 多一个不属于可见项的 id
    expect(buildSortPatches(visible, ['t1', 't2', 't99'])).toEqual([
      { id: 't1', sortOrder: 1 },
      { id: 't2', sortOrder: 2 },
      { id: 't3', sortOrder: 3 },
    ]);

    // 重复 id（长度对但集合不对）
    expect(buildSortPatches(visible, ['t1', 't1', 't2'])).toEqual([
      { id: 't1', sortOrder: 1 },
      { id: 't2', sortOrder: 2 },
      { id: 't3', sortOrder: 3 },
    ]);
  });

  it('空列表返回空补丁', () => {
    expect(buildSortPatches([], [])).toEqual([]);
  });

  it('位次本身不连续时同样按大小分配（不假设 0..n-1）', () => {
    const visible = items([1, 100, 1000]);
    const patches = buildSortPatches(visible, ['t1000', 't1', 't100']);

    expect(patches).toEqual([
      { id: 't1000', sortOrder: 1 },
      { id: 't1', sortOrder: 100 },
      { id: 't100', sortOrder: 1000 },
    ]);
  });

  it('单条列表拖拽后位次不变', () => {
    expect(buildSortPatches(items([5]), ['t5'])).toEqual([{ id: 't5', sortOrder: 5 }]);
  });
});

describe('isReorderEffective', () => {
  it('位置变了才有效', () => {
    expect(isReorderEffective(0, 2)).toBe(true);
    expect(isReorderEffective(3, 1)).toBe(true);
  });

  it('★ 原地放回不算变化（拖起来看看再反悔是常见操作）', () => {
    expect(isReorderEffective(1, 1)).toBe(false);
  });

  it('非法下标不算变化', () => {
    expect(isReorderEffective(-1, 2)).toBe(false);
    expect(isReorderEffective(2, -1)).toBe(false);
  });
});

describe('★ toMoveTarget（差一位的换算）', () => {
  it('往下拖：插入位次要减一（源项拿掉后后面全前移了一位）', () => {
    // [A,B,C] 把 A 拖到 B 与 C 之间 → 原数组插入位次 2 → 拿掉 A 后是下标 1
    expect(toMoveTarget(2, 0)).toBe(1);
  });

  it('★ 实际效果：拖到两行之间就落在两行之间', () => {
    const list = ['A', 'B', 'C'];

    // 拖 A 到 B 与 C 之间
    expect(moveItem(list, 0, toMoveTarget(2, 0))).toEqual(['B', 'A', 'C']);

    // 拖 A 到底部
    expect(moveItem(list, 0, toMoveTarget(3, 0))).toEqual(['B', 'C', 'A']);

    // 拖 C 到顶部
    expect(moveItem(list, 2, toMoveTarget(0, 2))).toEqual(['C', 'A', 'B']);

    // 拖 C 到 A 与 B 之间
    expect(moveItem(list, 2, toMoveTarget(1, 2))).toEqual(['A', 'C', 'B']);
  });

  it('往上拖不需要换算', () => {
    expect(toMoveTarget(0, 2)).toBe(0);
    expect(toMoveTarget(1, 2)).toBe(1);
  });

  it('插在源项自己前面等于原地不动', () => {
    expect(toMoveTarget(1, 1)).toBe(1);
    expect(toMoveTarget(2, 2)).toBe(2);
  });
});
