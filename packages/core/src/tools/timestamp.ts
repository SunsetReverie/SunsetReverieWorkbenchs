import { formatRelativeTime } from '../time';
import { toLocalDateKey } from '../time';

/**
 * 时间戳 ↔ 日期。
 *
 * ## 「秒还是毫秒」的判定是这里唯一的难点
 *
 * 同一个数字 `1700000000` 按秒算是 2023 年，按毫秒算是 1970 年 ——
 * 差 1000 倍。没有元信息时只能靠**量级**推断，而推断必然有边界：
 *
 * - `1e11` 毫秒 = 1973 年，`1e11` 秒 = 公元 5138 年；
 * - 现实里的**秒级**时间戳在 2001 年之后就不小于 `1e9`，
 *   而**毫秒级**的在 1973 年之后就大于 `1e11`。
 *
 * 因此以 `1e11` 为界：小于它按秒理解。这个边界在 5138 年之前都成立 ——
 * 值得把它写下来，因为「为什么是 1e11」不是一个自明的数字。
 *
 * 用户也可以显式指定单位，那就跳过推断。
 */

/**
 * 秒 / 毫秒的判定边界。
 *
 * 小于它按**秒**理解（见文件头对边界来源的说明）。
 */
const SECONDS_UPPER_BOUND = 1e11;

/** 解析结果 */
export type TimestampParseResult =
  { ok: true; ms: number; unit: 's' | 'ms'; inferred: boolean } | { ok: false; error: string };

/**
 * 解析时间戳文本。
 *
 * @param input 文本（允许带千分位空格与正负号）
 * @param unit 显式单位；不传则按量级推断
 * @returns 解析结果（毫秒）
 */
export function parseTimestamp(input: string, unit?: 's' | 'ms'): TimestampParseResult {
  const trimmed = input.trim().replace(/[_\s,]/g, '');
  if (!trimmed) return { ok: false, error: '请输入时间戳' };

  if (!/^-?\d+$/.test(trimmed)) {
    return { ok: false, error: '时间戳必须是整数（秒或毫秒）' };
  }

  const value = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(value)) return { ok: false, error: '时间戳超出可表示范围' };

  if (unit) return { ok: true, ms: unit === 's' ? value * 1000 : value, unit, inferred: false };

  const inferred: 's' | 'ms' = Math.abs(value) < SECONDS_UPPER_BOUND ? 's' : 'ms';
  return {
    ok: true,
    ms: inferred === 's' ? value * 1000 : value,
    unit: inferred,
    inferred: true,
  };
}

/** 一个时刻的各种表示 */
export interface TimestampView {
  /** 毫秒时间戳 */
  ms: number;
  /** 秒时间戳（向下取整） */
  seconds: number;
  /** ISO 8601（UTC） */
  iso: string;
  /** 本地日期时间（人类可读） */
  local: string;
  /** 本地日期（`YYYY-MM-DD`） */
  date: string;
  /** 相对现在（如「3 天前」） */
  relative: string;
  /** 星期几 */
  weekday: string;
}

/**
 * 把一个毫秒时刻展开成各种表示。
 *
 * @param ms 毫秒时间戳
 * @param now 当前时间（可注入，便于测试）
 * @returns 各种表示
 */
export function describeTimestamp(ms: number, now: number = Date.now()): TimestampView {
  const date = new Date(ms);

  if (Number.isNaN(date.getTime())) {
    throw new RangeError('时间戳超出 Date 的可表示范围');
  }

  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getDay()] ?? '';

  return {
    ms,
    seconds: Math.floor(ms / 1000),
    iso: date.toISOString(),
    // 不用 toLocaleString：它的输出随环境（时区、语言、是否 24 小时制）而变化，
    // 而一个「每次显示都不一样」的转换结果会让人怀疑工具算错了
    local: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
      date.getHours(),
    )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
    date: toLocalDateKey(ms),
    relative: formatRelativeTime(ms, now),
    weekday,
  };
}

/**
 * 补零到两位。
 *
 * @param value 数值
 * @returns 两位字符串
 */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 把「日期时间」文本解析成毫秒。
 *
 * 接受 `YYYY-MM-DD`、`YYYY-MM-DD HH:mm(:ss)`、`YYYY/MM/DD` 三种写法。
 *
 * ⚠️ 刻意**不**用 `new Date(text)`：它对 `2026-09-16` 按 **UTC** 解释，
 * 而对 `2026/09/16` 按**本地时间**解释 —— 同一个工具里两种写法差 8 小时，
 * 是那种「偶尔差一天」的典型来源。这里统一按本地时间构造。
 *
 * @param input 日期时间文本
 * @returns 毫秒；无法解析时为 null
 */
export function parseDateTime(input: string): number | null {
  const matched =
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(
      input.trim(),
    );
  if (!matched) return null;

  const [, year, month, day, hour, minute, second] = matched;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour ?? 0),
    Number(minute ?? 0),
    Number(second ?? 0),
  );

  // 构造出的日期若与输入不符，说明是 2 月 30 日这类不存在的日期
  // （Date 会自动往后顺延，不校验的话会静默给出一个别的日期）
  if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day)
  ) {
    return null;
  }

  return date.getTime();
}
