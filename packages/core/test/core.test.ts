import { describe, expect, it } from 'vitest';
import {
  buildExcerpt,
  diffLocalDays,
  formatDuration,
  progressFromCounts,
  resolveDueState,
  segmentForFts,
  summarizeProgress,
  toFtsMatchExpression,
  toLocalDateKey,
} from '../src';

/** 构造一个本地时间的时间戳，避免测试受运行环境时区影响 */
function localTime(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
}

describe('resolveDueState · 到期判定', () => {
  const now = localTime(2026, 9, 15, 10, 0);

  it('无截止时间返回 none', () => {
    expect(resolveDueState(null, now).kind).toBe('none');
  });

  it('已完成的待办不再提示到期', () => {
    expect(resolveDueState(now - 3 * 86400000, now, 'done').kind).toBe('none');
  });

  it('已过截止时间判定为逾期，且至少显示 1 天', () => {
    // 刚过 5 分钟也应算逾期，但不能显示成「逾期 0 天」
    const state = resolveDueState(now - 5 * 60 * 1000, now);
    expect(state.kind).toBe('overdue');
    if (state.kind === 'overdue') expect(state.days).toBe(1);
  });

  it('跨天逾期按本地日计算天数', () => {
    const state = resolveDueState(localTime(2026, 9, 13, 23, 0), now);
    expect(state.kind).toBe('overdue');
    if (state.kind === 'overdue') expect(state.days).toBe(2);
  });

  it('今天 23:59:59.999 仍算今天', () => {
    const state = resolveDueState(localTime(2026, 9, 15, 23, 59), now);
    expect(state.kind).toBe('today');
  });

  it('次日 00:00 算明天（日界边界）', () => {
    expect(resolveDueState(localTime(2026, 9, 16, 0, 0), now).kind).toBe('tomorrow');
  });

  it('更晚的日期显示月日', () => {
    const state = resolveDueState(localTime(2026, 9, 20, 9, 0), now);
    expect(state.kind).toBe('later');
    if (state.kind === 'later') expect(state.label).toBe('9月20日');
  });

  it('非法时间戳抛 TypeError', () => {
    expect(() => resolveDueState(Number.NaN, now)).toThrow(TypeError);
  });
});

describe('diffLocalDays · 本地日差', () => {
  it('23:59 与次日 00:01 相差 1 天', () => {
    const a = localTime(2026, 9, 15, 23, 59);
    const b = localTime(2026, 9, 16, 0, 1);
    expect(diffLocalDays(a, b)).toBe(1);
  });

  it('同一天内任意时刻相差 0 天', () => {
    expect(diffLocalDays(localTime(2026, 9, 15, 0, 1), localTime(2026, 9, 15, 23, 59))).toBe(0);
  });

  it('反向计算得到负数', () => {
    expect(diffLocalDays(localTime(2026, 9, 16), localTime(2026, 9, 15))).toBe(-1);
  });
});

describe('toLocalDateKey · 本地日期键', () => {
  it('生成 YYYY-MM-DD 且按本地时区归日', () => {
    expect(toLocalDateKey(localTime(2026, 9, 5, 3, 0))).toBe('2026-09-05');
  });
});

describe('segmentForFts · 中文分词', () => {
  it('CJK 逐字切分', () => {
    expect(segmentForFts('个人工作台')).toBe('个 人 工 作 台');
  });

  it('非 CJK 内容原样保留', () => {
    expect(segmentForFts('Vue 3')).toBe('Vue 3');
  });

  it('中英混排', () => {
    expect(segmentForFts('Vue 响应式')).toBe('Vue 响 应 式');
  });

  it('空输入返回空串', () => {
    expect(segmentForFts('')).toBe('');
  });
});

describe('toFtsMatchExpression · MATCH 表达式', () => {
  it('多字中文包成短语，保证不匹配乱序结果', () => {
    expect(toFtsMatchExpression('工作台')).toBe('"工 作 台"');
  });

  it('空关键词返回空串（调用方应跳过查询）', () => {
    expect(toFtsMatchExpression('   ')).toBe('');
  });

  it('双引号被转义，不会破坏短语语法', () => {
    expect(toFtsMatchExpression('a"b')).toContain('""');
  });
});

describe('summarizeProgress · 进度统计', () => {
  it('空列表不除零', () => {
    expect(summarizeProgress([])).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it('四舍五入到整数百分比', () => {
    const todos = [{ status: 'done' }, { status: 'doing' }, { status: 'todo' }];
    expect(summarizeProgress(todos)).toEqual({ done: 1, total: 3, percent: 33 });
  });
});

describe('formatDuration · 时长格式化', () => {
  it('小于 1 分钟显示秒', () => {
    expect(formatDuration(30)).toBe('30 秒');
  });

  it('整点小时不显示 0 分', () => {
    expect(formatDuration(7200)).toBe('2 小时');
  });

  it('时分组合', () => {
    expect(formatDuration(9000)).toBe('2 小时 30 分');
  });

  it('负数抛 RangeError', () => {
    expect(() => formatDuration(-1)).toThrow(RangeError);
  });
});

describe('buildExcerpt · 摘要生成', () => {
  it('无关键词时截断正文开头', () => {
    expect(buildExcerpt('a'.repeat(200), '', 10)).toBe(`${'a'.repeat(20)}…`);
  });

  it('有关键词时前后保留上下文', () => {
    const excerpt = buildExcerpt('前面内容关键词后面内容', '关键词', 2);
    expect(excerpt).toContain('关键词');
    expect(excerpt.startsWith('…')).toBe(true);
  });
});

describe('progressFromCounts · 进度百分比', () => {
  it('总数 0 时百分比为 0（不产生 NaN）', () => {
    expect(progressFromCounts(0, 0)).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it('正常四舍五入', () => {
    expect(progressFromCounts(1, 3).percent).toBe(33);
    expect(progressFromCounts(2, 3).percent).toBe(67);
    expect(progressFromCounts(13, 20).percent).toBe(65);
  });

  it('全部完成与全未完成是边界值', () => {
    expect(progressFromCounts(5, 5).percent).toBe(100);
    expect(progressFromCounts(0, 5).percent).toBe(0);
  });

  it('summarizeProgress 与计数版本结果一致（前后端共用同一份公式）', () => {
    const todos = [{ status: 'done' }, { status: 'todo' }, { status: 'doing' }, { status: 'done' }];

    expect(summarizeProgress(todos)).toEqual(progressFromCounts(2, 4));
  });
});
