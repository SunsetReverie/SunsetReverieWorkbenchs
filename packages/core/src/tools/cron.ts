/**
 * Cron 表达式解析与「下次执行时间」推算。
 *
 * ## 为什么不用 `cron-parser` 之类的库
 *
 * 它要么拖进 luxon（几十 KB，只为算个日历），要么把 `Date` 换成
 * 自己的时间对象 —— 而工具箱的全部承诺是「纯函数、本地算完」，
 * 这里需要的只是标准 5 段语法的**子集**（`*` `a` `a-b` `a-b/s` `a,b`），
 * 自研约 100 行，行为完全可读可测。
 *
 * ## 跳进法而不是逐分钟试
 *
 * 朴素做法是从现在开始**一分钟一分钟**地试，直到命中：
 * `0 0 1 1 *`（每年 1 月 1 日）要试三十多万次。这里按
 * 「月 → 日 → 时 → 分」逐级跳到下一个候选，年表达式几步就能算出来。
 */

/** 往后最多找几年（防止 `0 0 30 2 *` 这类永远不成立的表达式把循环跑穿） */
const SEARCH_YEARS = 4;

/** 五个字段的定义范围（周允许 7，语义上等同 0） */
const FIELD_BOUNDS = [
  { name: '分钟', min: 0, max: 59 },
  { name: '小时', min: 0, max: 23 },
  { name: '日', min: 1, max: 31 },
  { name: '月', min: 1, max: 12 },
  { name: '星期', min: 0, max: 7 },
] as const;

/** 常用别名 */
const ALIASES: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

/** 解析后的字段（已展开成具体取值，按升序去重） */
export interface CronFields {
  minutes: number[];
  hours: number[];
  daysOfMonth: number[];
  months: number[];
  /** 0 = 周日 …… 6 = 周六（输入里的 7 会归一成 0） */
  daysOfWeek: number[];
  /** 「日」是否被限定（决定日与周是 AND 还是 OR 语义） */
  domRestricted: boolean;
  /** 「周」是否被限定 */
  dowRestricted: boolean;
}

/** 解析结果 */
export type CronParseResult = { ok: true; fields: CronFields } | { ok: false; error: string };

/** 推算结果 */
export type CronNextRunsResult = { ok: true; runs: Date[] } | { ok: false; error: string };

/** 单个字段的解析结果 */
type FieldResult = { ok: true; values: number[] } | { ok: false; error: string };

/**
 * 解析一个字段（逗号分隔的若干段，每段可带范围与步长）。
 *
 * > 注释里不要连写「星号紧跟斜杠」——那串字符会提前结束块注释，
 * > 整个文件都编译不过。需要举例时写成「5/2 这样的步长写法」。
 *
 * @param text 字段文本，如 `1-5`（范围）、`5/2`（步长）、`1,3,5`（枚举）
 * @param index 字段序号（0 = 分钟 …… 4 = 星期）
 * @returns 展开后的取值
 */
function parseField(text: string, index: number): FieldResult {
  const bounds = FIELD_BOUNDS[index];
  if (!bounds) return { ok: false, error: 'cron 需要 5 个字段' };

  const values = new Set<number>();

  for (const chunk of text.split(',')) {
    const [rangeText = '', stepText] = chunk.split('/');

    let step = 1;
    if (stepText !== undefined) {
      step = Number(stepText);
      if (!Number.isInteger(step) || step < 1) {
        return { ok: false, error: `${bounds.name}的步长「${stepText}」要是正整数` };
      }
    }

    let start: number;
    let end: number;

    if (rangeText === '*' || rangeText === '') {
      start = bounds.min;
      end = bounds.max;
    } else if (rangeText.includes('-')) {
      const [from, to] = rangeText.split('-');
      start = Number(from);
      end = Number(to);

      if (!Number.isInteger(start) || !Number.isInteger(end)) {
        return { ok: false, error: `${bounds.name}的范围「${rangeText}」写错了` };
      }
    } else {
      start = Number(rangeText);
      if (!Number.isInteger(start)) {
        return { ok: false, error: `${bounds.name}里的「${rangeText}」不是数字` };
      }
      // 带步长的单值（如 `5/10`）表示「从 5 开始按步长走到上界」
      end = stepText === undefined ? start : bounds.max;
    }

    if (start < bounds.min || end > bounds.max || start > end) {
      return {
        ok: false,
        error: `${bounds.name}的取值要在 ${bounds.min}~${bounds.max} 之内`,
      };
    }

    for (let value = start; value <= end; value += step) values.add(value);
  }

  if (values.size === 0) return { ok: false, error: `${bounds.name}没有匹配到任何值` };

  return { ok: true, values: [...values].sort((a, b) => a - b) };
}

/**
 * 解析 cron 表达式（5 段：分 时 日 月 周，支持 `@daily` 等别名）。
 *
 * @param expression 表达式
 * @returns 字段集合；语法有误时给出可读的原因
 */
export function parseCron(expression: string): CronParseResult {
  const text = expression.trim().replace(/\s+/g, ' ');
  if (!text) return { ok: false, error: '表达式为空' };

  const normalized = ALIASES[text.toLowerCase()] ?? text;
  const parts = normalized.split(' ');

  if (parts.length !== 5) {
    return { ok: false, error: `需要 5 个字段（分 时 日 月 周），当前是 ${parts.length} 个` };
  }

  const parsed: number[][] = [];

  for (let index = 0; index < 5; index += 1) {
    const result = parseField(parts[index] ?? '', index);
    if (!result.ok) return result;

    parsed.push(result.values);
  }

  // 星期里的 7 按标准等价于 0（周日），归一后去重
  const daysOfWeek = [...new Set((parsed[4] ?? []).map((day) => (day === 7 ? 0 : day)))].sort(
    (a, b) => a - b,
  );

  return {
    ok: true,
    fields: {
      minutes: parsed[0] ?? [],
      hours: parsed[1] ?? [],
      daysOfMonth: parsed[2] ?? [],
      months: parsed[3] ?? [],
      daysOfWeek,
      // 「不是纯星号」就算被限定：带步长的写法在日字段同样会与周形成 OR
      domRestricted: (parts[2] ?? '') !== '*',
      dowRestricted: (parts[4] ?? '') !== '*',
    },
  };
}

/**
 * 判断某天是否命中「日 / 周」条件。
 *
 * 标准 cron 的语义：两者都被限定时取**并集**（`0 0 1 * 1` 是
 * 「每月 1 日**或**每周一」），只有一方受限时由它决定。
 *
 * @param date 日期
 * @param fields 解析后的字段
 * @returns 是否命中
 */
function dayMatches(date: Date, fields: CronFields): boolean {
  const hitDom = fields.daysOfMonth.includes(date.getDate());
  const hitDow = fields.daysOfWeek.includes(date.getDay());

  // 未受限的一方恒为 true，因此写法统一成 AND 即可
  if (fields.domRestricted && fields.dowRestricted) return hitDom || hitDow;

  return hitDom && hitDow;
}

/**
 * 推算接下来的执行时间。
 *
 * @param expression 表达式
 * @param count 需要几次（1~20）
 * @param from 起点（默认现在；测试传固定时间）
 * @returns 执行时间列表（本地时区）；表达式非法时报错
 */
export function nextCronRuns(
  expression: string,
  count = 5,
  from: Date = new Date(),
): CronNextRunsResult {
  const parsed = parseCron(expression);
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const { fields } = parsed;
  const wanted = Math.min(Math.max(Math.floor(count) || 1, 1), 20);

  // 从**下一分钟**开始：当前这一分钟已经开始了，不算「下次」
  const cursor = new Date(from.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const until = new Date(from.getTime());
  until.setFullYear(until.getFullYear() + SEARCH_YEARS);

  const runs: Date[] = [];

  while (runs.length < wanted && cursor <= until) {
    if (!fields.months.includes(cursor.getMonth() + 1)) {
      cursor.setMonth(cursor.getMonth() + 1, 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    if (!dayMatches(cursor, fields)) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    if (!fields.hours.includes(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
      continue;
    }

    if (!fields.minutes.includes(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
      continue;
    }

    runs.push(new Date(cursor.getTime()));
    cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
  }

  return { ok: true, runs };
}

/**
 * 把执行时间格式化成 `2026-09-19 09:00 周六`。
 *
 * 放在 core 而不是界面里：网页版与桌面端要显示同一个字符串。
 *
 * @param date 时间
 * @returns 展示文本
 */
export function formatCronRun(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()] ?? '';

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())} ${weekday}`
  );
}
