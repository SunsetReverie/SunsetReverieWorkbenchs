import { randomBytes } from 'node:crypto';

/**
 * ULID 生成器。
 *
 * 为什么主键不用自增整数、也不用随机 UUID：
 * - **按时间有序**：前缀是时间戳，因此索引局部性好，创建顺序 = 字典序；
 * - **全局唯一且可离线生成**：将来若做多设备同步/导入合并，不会撞 ID；
 * - **可读且长度固定 26 字符**：日志与 URL 里都比 UUID 好认。
 *
 * 结构：48 bit 时间（毫秒）+ 80 bit 随机，用 Crockford Base32 编码。
 */

/** Crockford Base32 字母表（去掉了 I / L / O / U，避免与 1 / 0 混淆） */
const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 时间戳部分占 10 个字符 */
const TIME_LEN = 10;

/** 随机部分占 16 个字符 */
const RANDOM_LEN = 16;

/** ULID 总长度 */
export const ULID_LENGTH = TIME_LEN + RANDOM_LEN;

/**
 * 把数字按 Crockford Base32 编码为指定长度。
 *
 * @param value 待编码的非负整数
 * @param length 目标字符数（不足时左补 '0'）
 * @returns 定长编码结果
 */
function encodeTime(value: number, length: number): string {
  let remaining = value;
  let output = '';
  for (let i = 0; i < length; i += 1) {
    output = ENCODING[remaining % 32] + output;
    remaining = Math.floor(remaining / 32);
  }
  return output;
}

/**
 * 生成随机部分（80 bit）。
 *
 * @param length 目标字符数
 * @returns 编码后的随机串
 */
function encodeRandom(length: number): string {
  const bytes = randomBytes(length);
  let output = '';
  for (let i = 0; i < length; i += 1) {
    output += ENCODING[(bytes[i] as number) % 32];
  }
  return output;
}

/**
 * 生成一个新的 ULID。
 *
 * @param now 时间戳（Unix 毫秒）；显式传入以便测试，默认取当前时间
 * @returns 26 位大写 ULID
 * @throws 当 now 超出 48 bit 可表示范围时抛出 RangeError
 */
export function ulid(now: number = Date.now()): string {
  if (!Number.isInteger(now) || now < 0 || now > 0xffffffffffff) {
    throw new RangeError('ULID 时间戳必须是 0 ~ 2^48-1 之间的整数');
  }
  return encodeTime(now, TIME_LEN) + encodeRandom(RANDOM_LEN);
}

/**
 * 判断字符串是否为合法的 ULID。
 *
 * @param value 待校验的值
 * @returns 是否为 26 位 Crockford Base32 字符串
 */
export function isUlid(value: unknown): value is string {
  return (
    typeof value === 'string' && value.length === ULID_LENGTH && /^[0-9A-HJKMNP-TV-Z]+$/.test(value)
  );
}
