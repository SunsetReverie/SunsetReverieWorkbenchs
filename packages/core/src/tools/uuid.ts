/**
 * UUID v4 生成。
 *
 * ## 为什么不用 `Math.random()`
 *
 * v4 的全部强度都来自随机性 —— 用 `Math.random()` 生成的话，
 * 它是个可预测的 PRNG，同一进程里连续生成的值可以被推断出来。
 * 虽然这个工具只是「生成个 id」，但一个**看起来像 UUID 却可预测**的字符串
 * 比一个明显不像的字符串更危险：它会被当成真的唯一标识用到别处。
 *
 * `crypto.getRandomValues` 在浏览器与 Node 里都是标准全局，因此 core 仍是同构的。
 */

/**
 * 随机字节数（v4 需要 16 字节）。
 */
const BYTES = 16;

/**
 * 生成一个 v4 UUID。
 *
 * @returns 形如 `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx` 的字符串
 */
export function uuidV4(): string {
  const bytes = new Uint8Array(BYTES);
  crypto.getRandomValues(bytes);

  /*
   * 按 RFC 4122 设置版本位与变体位：
   * - 第 7 字节高 4 位固定为 0100（版本 4）；
   * - 第 9 字节高 2 位固定为 10（变体 RFC 4122）。
   *
   * 不改这两处的话，生成的只是一个「随机的 32 位十六进制串」——
   * 大多数场景能用，但任何按规范校验的工具都会拒绝它。
   */
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

/**
 * 批量生成。
 *
 * @param count 数量（会被夹到 1 ~ 1000，避免一次点出十万条把界面噎住）
 * @returns UUID 列表
 */
export function uuidBatch(count: number): string[] {
  const safe = Math.min(Math.max(Math.floor(count) || 1, 1), 1000);
  return Array.from({ length: safe }, () => uuidV4());
}

/**
 * 校验一个字符串是否是合法 UUID。
 *
 * 只做形状校验（各组十六进制位数、版本与变体位），不做长度之外的
 * 语义判断 —— 一个「校验工具」报出它自己都说不清的结论还不如不报。
 *
 * @param text 待校验文本
 * @returns 是否合法
 */
export function isValidUuid(text: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    text.trim(),
  );
}
