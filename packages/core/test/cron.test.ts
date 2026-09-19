import { describe, expect, it } from 'vitest';
import { formatCronRun, nextCronRuns, parseCron } from '../src';

/**
 * 固定起点：2026-09-18 是**周五** 10:00（本地时间）。
 *
 * 用「构造本地时间」而不是 ISO 字符串：cron 是本地时间语义，
 * 用 UTC 字符串在非零时区下会整体偏移。
 */
const FROM = new Date(2026, 8, 18, 10, 0, 0);

describe('★ Cron 解析', () => {
  it('展开步长、范围与枚举', () => {
    const step = parseCron('*/15 * * * *');
    expect(step.ok && step.fields.minutes).toEqual([0, 15, 30, 45]);

    const range = parseCron('0 9 * * 1-5');
    expect(range.ok && range.fields.hours).toEqual([9]);
    expect(range.ok && range.fields.daysOfWeek).toEqual([1, 2, 3, 4, 5]);

    const list = parseCron('1,3,5 0 1 * *');
    expect(list.ok && list.fields.minutes).toEqual([1, 3, 5]);
  });

  it('星期里的 7 归一为 0（周日）', () => {
    const result = parseCron('0 0 * * 7');
    expect(result.ok && result.fields.daysOfWeek).toEqual([0]);
  });

  it('支持 @daily 这类别名', () => {
    const result = parseCron('@daily');
    expect(result.ok && result.fields.hours).toEqual([0]);
    expect(result.ok && result.fields.minutes).toEqual([0]);
  });

  it('记录「日 / 周」是否受限（决定 AND 还是 OR）', () => {
    const both = parseCron('0 0 1 * 1');
    expect(both.ok && both.fields.domRestricted).toBe(true);
    expect(both.ok && both.fields.dowRestricted).toBe(true);

    const domOnly = parseCron('0 0 1 * *');
    expect(domOnly.ok && domOnly.fields.domRestricted).toBe(true);
    expect(domOnly.ok && domOnly.fields.dowRestricted).toBe(false);
  });

  it('非法表达式给出可读原因，而不是笼统报错', () => {
    expect(parseCron('').ok).toBe(false);
    expect(parseCron('* * *').ok).toBe(false);

    const over = parseCron('99 * * * *');
    expect(over.ok).toBe(false);
    expect(over.ok === false && over.error).toContain('分钟');

    expect(parseCron('* * * * abc').ok).toBe(false);
    expect(parseCron('*/0 * * * *').ok).toBe(false);
    // 范围写反（10-5）同样要拦住
    expect(parseCron('10-5 * * * *').ok).toBe(false);
  });
});

describe('★ Cron 下次执行时间', () => {
  it('工作日 9 点：周五 10 点之后的下一次是周一', () => {
    const result = nextCronRuns('0 9 * * 1-5', 2, FROM);
    if (!result.ok) throw new Error(result.error);

    expect(formatCronRun(result.runs[0]!)).toBe('2026-09-21 09:00 周一');
    expect(formatCronRun(result.runs[1]!)).toBe('2026-09-22 09:00 周二');
  });

  it('每 30 分钟：从 10:07 起是 10:30、11:00', () => {
    const result = nextCronRuns('*/30 * * * *', 2, new Date(2026, 8, 18, 10, 7));
    if (!result.ok) throw new Error(result.error);

    expect(result.runs.map(formatCronRun)).toEqual([
      '2026-09-18 10:30 周五',
      '2026-09-18 11:00 周五',
    ]);
  });

  it('按月跳进（而不是逐分钟试）：每年 1 月 1 日能一步算出来', () => {
    const result = nextCronRuns('0 0 1 1 *', 2, FROM);
    if (!result.ok) throw new Error(result.error);

    expect(formatCronRun(result.runs[0]!)).toBe('2027-01-01 00:00 周五');
    expect(formatCronRun(result.runs[1]!)).toBe('2028-01-01 00:00 周六');
  });

  it('★ 日与周都限定时取并集（每月 1 日**或**每周一）', () => {
    const result = nextCronRuns('0 0 1 * 1', 3, FROM);
    if (!result.ok) throw new Error(result.error);

    expect(formatCronRun(result.runs[0]!)).toBe('2026-09-21 00:00 周一');
    expect(formatCronRun(result.runs[1]!)).toBe('2026-09-28 00:00 周一');
    // 第三次是 10-01 —— 由「1 日」这条分支命中，证明两个条件是并集而非交集
    expect(formatCronRun(result.runs[2]!)).toBe('2026-10-01 00:00 周四');
  });

  it('永远不成立的日子返回空列表（而不是死循环）', () => {
    const result = nextCronRuns('0 0 30 2 *', 3, FROM);
    expect(result.ok && result.runs).toEqual([]);
  });

  it('非法表达式在推算阶段也报错', () => {
    const result = nextCronRuns('nope', 3, FROM);
    expect(result.ok).toBe(false);
  });

  it('次数被夹到 1~20', () => {
    const many = nextCronRuns('* * * * *', 99 as number, FROM);
    expect(many.ok && many.runs.length).toBe(20);

    const none = nextCronRuns('* * * * *', 0 as number, FROM);
    expect(none.ok && none.runs.length).toBe(1);
  });
});
