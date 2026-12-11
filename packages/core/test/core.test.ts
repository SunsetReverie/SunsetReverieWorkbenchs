import { describe, expect, it } from 'vitest';
import {
  buildExcerpt,
  buildExcerptFromMarkdown,
  countWords,
  diffLocalDays,
  formatDuration,
  formatRelativeTime,
  isDueSoon,
  progressFromCounts,
  resolveDueState,
  resolveWorkCountdown,
  secondsUntilLocalClock,
  segmentForFts,
  summarizeProgress,
  toFtsMatchExpression,
  toLocalDateKey,
  toPlainText,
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

  it('同一天内时刻已过不算逾期（截止只选到日期，当天全天有效）', () => {
    // 上午添加「今天截止」的待办，不能立刻显示「已逾期 1 天」；
    // 带时刻的截止仍显示时刻
    const state = resolveDueState(now - 5 * 60 * 1000, now);
    expect(state.kind).toBe('today');
    if (state.kind === 'today') expect(state.label).toBe('今天 09:55');
  });

  it('纯日期截止（00:00）的今天不显示时刻', () => {
    const state = resolveDueState(localTime(2026, 9, 15, 0, 0), now);
    expect(state.kind).toBe('today');
    if (state.kind === 'today') expect(state.label).toBe('今天');
  });

  it('昨天截止算逾期 1 天', () => {
    const state = resolveDueState(localTime(2026, 9, 14, 10, 0), now);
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

describe('isDueSoon · 临近截止判定', () => {
  const now = localTime(2026, 9, 15, 10, 0);

  it('带时刻、剩余不足 2 小时 → true', () => {
    expect(isDueSoon(now + 60 * 60 * 1000, now)).toBe(true);
  });

  it('剩余恰好 2 小时 → true（窗口含边界）', () => {
    expect(isDueSoon(now + 2 * 60 * 60 * 1000, now)).toBe(true);
  });

  it('剩余超过 2 小时 → false', () => {
    expect(isDueSoon(now + 2 * 60 * 60 * 1000 + 1, now)).toBe(false);
  });

  it('纯日期截止（本地 00:00）不算临近：当天全天有效，没有时刻语义', () => {
    // 明天 00:00 距今晚 23:30 只有 30 分钟、落在窗口内，但它是纯日期截止
    expect(isDueSoon(localTime(2026, 9, 16, 0, 0), localTime(2026, 9, 15, 23, 30))).toBe(false);
  });

  it('已过期的截止不算临近（归逾期口径）', () => {
    expect(isDueSoon(now - 60 * 1000, now)).toBe(false);
  });

  it('已完成的待办不算临近', () => {
    expect(isDueSoon(now + 60 * 60 * 1000, now, 'done')).toBe(false);
  });

  it('无截止时间返回 false', () => {
    expect(isDueSoon(null, now)).toBe(false);
  });

  it('非法时间戳抛 TypeError', () => {
    expect(() => isDueSoon(Number.NaN, now)).toThrow(TypeError);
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

describe('secondsUntilLocalClock · 本地时刻倒计时', () => {
  it('按本地时区计算当天剩余秒数', () => {
    expect(secondsUntilLocalClock('18:00', localTime(2026, 9, 15, 17, 30))).toBe(1800);
  });

  it('恰好到点返回 0', () => {
    expect(secondsUntilLocalClock('18:00', localTime(2026, 9, 15, 18, 0))).toBe(0);
  });

  it('过了点返回 0，不顺延到次日', () => {
    const after = new Date(2026, 8, 15, 18, 0, 30).getTime();
    expect(secondsUntilLocalClock('18:00', after)).toBe(0);
  });

  it('跨本地日仍按当天计算', () => {
    expect(secondsUntilLocalClock('00:30', localTime(2026, 9, 16, 0, 10))).toBe(1200);
  });

  it('拒绝非法时刻', () => {
    expect(() => secondsUntilLocalClock('24:00', localTime(2026, 9, 15))).toThrow(RangeError);
    expect(() => secondsUntilLocalClock('18:60', localTime(2026, 9, 15))).toThrow(RangeError);
    expect(() => secondsUntilLocalClock('9:00', localTime(2026, 9, 15))).toThrow(RangeError);
  });
});

describe('resolveWorkCountdown · 上下班倒计时', () => {
  const workdays = [1, 2, 3, 4, 5];

  it('工作日上班前显示距上班', () => {
    const result = resolveWorkCountdown({
      now: localTime(2026, 12, 10, 8, 0),
      onworkTime: '09:00',
      offworkTime: '18:00',
      workdays,
    });
    expect(result.phase).toBe('before-work');
    expect(result.seconds).toBe(3600);
  });

  it('工作日上班中显示距下班', () => {
    const result = resolveWorkCountdown({
      now: localTime(2026, 12, 10, 10, 0),
      onworkTime: '09:00',
      offworkTime: '18:00',
      workdays,
    });
    expect(result.phase).toBe('working');
    expect(result.seconds).toBe(8 * 3600);
  });

  it('下班后停在 off，休息日显示 rest', () => {
    expect(
      resolveWorkCountdown({
        now: localTime(2026, 12, 10, 18, 30),
        onworkTime: '09:00',
        offworkTime: '18:00',
        workdays,
      }).phase,
    ).toBe('off');
    expect(
      resolveWorkCountdown({
        now: localTime(2026, 12, 12, 10, 0),
        onworkTime: '09:00',
        offworkTime: '18:00',
        workdays,
      }).phase,
    ).toBe('rest');
  });

  it('下班早于上班时按跨天计算', () => {
    const beforeStart = resolveWorkCountdown({
      now: localTime(2026, 12, 10, 10, 0),
      onworkTime: '22:00',
      offworkTime: '06:00',
      workdays,
    });
    expect(beforeStart.phase).toBe('before-work');
    expect(beforeStart.seconds).toBe(12 * 3600);

    const afterStart = resolveWorkCountdown({
      now: localTime(2026, 12, 10, 23, 0),
      onworkTime: '22:00',
      offworkTime: '06:00',
      workdays,
    });
    expect(afterStart.phase).toBe('working');
    expect(afterStart.seconds).toBe(7 * 3600);

    const nextDayEarly = resolveWorkCountdown({
      now: localTime(2026, 12, 11, 2, 0),
      onworkTime: '22:00',
      offworkTime: '06:00',
      workdays,
    });
    expect(nextDayEarly.phase).toBe('working');
    expect(nextDayEarly.seconds).toBe(4 * 3600);
  });

  it('非法时刻抛 RangeError', () => {
    expect(() =>
      resolveWorkCountdown({
        now: localTime(2026, 12, 10, 10, 0),
        onworkTime: '9:00',
        offworkTime: '18:00',
        workdays,
      }),
    ).toThrow(RangeError);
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

describe('toPlainText · Markdown 转纯文本', () => {
  it('去掉标题、强调与行首标记', () => {
    expect(toPlainText('# 标题\n\n**重点**内容')).toBe('标题 重点内容');
  });

  it('链接与图片只保留文字', () => {
    expect(toPlainText('[设计稿](https://a.com) 与 ![封面](img.png)')).toBe('设计稿 与 封面');
  });

  it('代码块整体丢弃（摘要里不该出现代码）', () => {
    expect(toPlainText('说明\n\n```js\nconst a = 1;\n```\n\n结束')).toBe('说明 结束');
  });

  it('行内代码保留内容但去掉反引号', () => {
    expect(toPlainText('使用 `pnpm dev` 启动')).toBe('使用 pnpm dev 启动');
  });

  it('列表与引用标记被去掉', () => {
    expect(toPlainText('- 第一项\n- 第二项\n\n> 引用')).toBe('第一项 第二项 引用');
  });

  it('分隔线与表格分隔行被去掉', () => {
    expect(toPlainText('上面\n\n---\n\n下面')).toBe('上面 下面');
    expect(toPlainText('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe('a b 1 2');
  });

  it('空输入返回空串', () => {
    expect(toPlainText('')).toBe('');
    expect(toPlainText('   \n  ')).toBe('');
  });
});

describe('countWords · 字数统计', () => {
  it('中文按字符计数', () => {
    expect(countWords('液态玻璃')).toBe(4);
  });

  it('英文按单词计数', () => {
    expect(countWords('liquid glass design')).toBe(3);
  });

  it('中英混排分别计数，不重复', () => {
    // 中文 4 字 + 英文 2 词
    expect(countWords('液态玻璃 liquid glass')).toBe(6);
  });

  it('标点与空白不计', () => {
    expect(countWords('你好，世界！')).toBe(4);
    expect(countWords('  hello   world  ')).toBe(2);
  });

  it('空输入为 0', () => {
    expect(countWords('')).toBe(0);
  });
});

describe('buildExcerptFromMarkdown · 摘要生成', () => {
  it('短内容原样返回（已去标记）', () => {
    expect(buildExcerptFromMarkdown('**短**内容')).toBe('短内容');
  });

  it('超长内容截断并加省略号', () => {
    const excerpt = buildExcerptFromMarkdown('甲'.repeat(300), 10);
    expect(excerpt).toHaveLength(11);
    expect(excerpt.endsWith('…')).toBe(true);
  });
});

describe('formatRelativeTime · 相对时间', () => {
  const now = localTime(2026, 9, 16, 15, 0);

  it('一分钟内显示「刚刚」', () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe('刚刚');
  });

  it('时钟偏差导致的负值也按「刚刚」处理，不报错', () => {
    expect(formatRelativeTime(now + 5_000, now)).toBe('刚刚');
  });

  it('一小时内按分钟', () => {
    expect(formatRelativeTime(now - 25 * 60_000, now)).toBe('25 分钟前');
  });

  it('同一天内按小时', () => {
    expect(formatRelativeTime(localTime(2026, 9, 16, 9, 0), localTime(2026, 9, 16, 15, 0))).toBe(
      '6 小时前',
    );
  });

  it('跨天用「昨天」而不是「20 小时前」', () => {
    // 这是本地日判定而非 24 小时差：19 小时前的昨天 20:00 应当说「昨天」
    expect(formatRelativeTime(localTime(2026, 9, 15, 20, 0), now)).toBe('昨天');
  });

  it('一周内按天数', () => {
    expect(formatRelativeTime(localTime(2026, 9, 13, 10, 0), now)).toBe('3 天前');
  });

  it('超过一周退回具体日期', () => {
    expect(formatRelativeTime(localTime(2026, 9, 1, 10, 0), now)).toBe('9月1日');
  });

  it('跨年时带上年份', () => {
    expect(formatRelativeTime(localTime(2025, 12, 20, 10, 0), now)).toBe('2025年12月20日');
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
