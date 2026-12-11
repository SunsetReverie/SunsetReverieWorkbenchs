/**
 * 日程时刻规则（纯函数）。
 *
 * 时刻只表示「当天几点」，不含日期也不含时区；跨天由 `date` 字段负责。
 * 校验与比较都按本地 24 小时制字典序处理，避免引入 Date 对象后又踩 UTC 偏移。
 */

const LOCAL_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * 校验本地时刻是否合法（`HH:mm`，00:00 ~ 23:59）。
 *
 * @param value 待校验字符串
 * @returns 是否合法
 */
export function isValidLocalTime(value: string): boolean {
  return LOCAL_TIME.test(value);
}

/**
 * 比较两个本地时刻。
 *
 * @param a 时刻 A
 * @param b 时刻 B
 * @returns a 早于 b 返回负数，晚于返回正数，相同返回 0
 */
export function compareLocalTimes(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * 校验日程起止时刻组合是否合法。
 *
 * 规则：时刻格式必须合法；有结束时刻就必须有开始时刻；
 * 结束必须晚于开始（相等视为无效，避免出现零长度日程）。
 * 两者都为空表示全天日程，合法。
 *
 * @param startTime 开始时刻；null 表示未指定
 * @param endTime 结束时刻；null 表示未指定
 * @returns 是否合法
 */
export function validateScheduleWindow(startTime: string | null, endTime: string | null): boolean {
  if (startTime && !isValidLocalTime(startTime)) return false;
  if (endTime && !isValidLocalTime(endTime)) return false;
  if (endTime && !startTime) return false;
  if (startTime && endTime && compareLocalTimes(startTime, endTime) >= 0) return false;
  return true;
}
