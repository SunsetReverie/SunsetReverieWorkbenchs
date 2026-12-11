/**
 * 心情记录的本地日期工具。
 *
 * 刻意不用 `toISOString().slice(0, 10)`：那是 UTC 日期，
 * 对 UTC+8 的用户在早上 8 点前会把「今天」算成昨天。
 */

const LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 按本地时区格式化日期键。
 *
 * @param input 日期或时间戳，默认当前时间
 * @returns `YYYY-MM-DD`
 */
export function formatLocalDate(input: Date | number = new Date()): string {
  const date = typeof input === 'number' ? new Date(input) : input;
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 校验日期键是否既是合法格式，又是真实存在的日期。
 *
 * `2026-02-30` 能通过正则但会被 Date 自动滚到 3 月 2 日，必须回比三个字段。
 *
 * @param value 待校验字符串
 * @returns 是否为合法本地日期
 */
export function isValidLocalDate(value: string): boolean {
  const match = LOCAL_DATE.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);

  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/**
 * 比较两个日期键（`YYYY-MM-DD` 字典序即时间序）。
 *
 * @param a 日期键
 * @param b 日期键
 * @returns a 早于 b 返回负数，晚于返回正数，相同返回 0
 */
export function compareLocalDates(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
