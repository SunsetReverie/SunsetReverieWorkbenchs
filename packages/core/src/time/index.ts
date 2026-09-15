/**
 * 时间工具（纯函数）。
 *
 * 全项目的时间约定：**存储与传输一律用 Unix 毫秒（UTC）**，
 * 只有在「按天聚合」「判断今天/明天」这类语义下才切到**本地时区**。
 *
 * 这个区分很重要：用 SQL 的 `date()` 切天是按 UTC 切的，
 * 在东八区会把「今天 08:00 之前」的记录算到昨天，导致看板数字整体偏移。
 */

/** 一天的毫秒数 */
export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 取某个时间戳所在**本地日**的零点（以毫秒返回）。
 *
 * @param timestamp Unix 毫秒
 * @returns 该时间戳所在本地日的 00:00:00.000 对应的 Unix 毫秒
 */
export function startOfLocalDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * 判断两个时间戳是否落在同一个**本地日**。
 *
 * @param a 时间戳 A（Unix 毫秒）
 * @param b 时间戳 B（Unix 毫秒）
 * @returns 是否同一天
 */
export function isSameLocalDay(a: number, b: number): boolean {
  return startOfLocalDay(a) === startOfLocalDay(b);
}

/**
 * 取本地日之差（b 相对 a 的天数）。
 *
 * 用于待办的「今天 / 明天 / 逾 n 天」判定。基于本地日零点相减，
 * 因此不受具体时刻影响（23:59 与次日 00:01 相差 1 天）。
 *
 * @param from 基准时间戳（Unix 毫秒）
 * @param to 对比时间戳（Unix 毫秒）
 * @returns 天数差；to 早于 from 时为负数
 */
export function diffLocalDays(from: number, to: number): number {
  return Math.round((startOfLocalDay(to) - startOfLocalDay(from)) / DAY_MS);
}

/**
 * 生成本地日的 `YYYY-MM-DD` 键，用于按天分组聚合。
 *
 * @param timestamp Unix 毫秒
 * @returns 形如 `2026-09-15` 的本地日期键
 */
export function toLocalDateKey(timestamp: number): string {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 格式化时间戳为 `HH:mm`（本地时区）。
 *
 * @param timestamp Unix 毫秒
 * @param hour12 是否使用 12 小时制，默认 false
 * @returns 形如 `14:05` 的字符串
 */
export function formatClock(timestamp: number, hour12 = false): string {
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12,
  });
}

/**
 * 格式化持续时长（秒 → 中文可读文本）。
 *
 * @param seconds 秒数（非负数）
 * @returns 形如 `2 小时 30 分` / `45 分` / `30 秒`
 * @throws 传入负数时抛出 RangeError
 */
export function formatDuration(seconds: number): string {
  if (seconds < 0) throw new RangeError('时长不能为负数');
  if (seconds < 60) return `${Math.round(seconds)} 秒`;

  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours === 0) return `${minutes} 分`;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours} 小时 ${minutes} 分`;
}
