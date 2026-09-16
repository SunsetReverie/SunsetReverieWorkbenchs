/**
 * Base64 编解码（UTF-8 安全）。
 *
 * ## 为什么不能直接用 `btoa` / `atob`
 *
 * `btoa` 只接受 Latin-1：`btoa('中文')` 会直接抛
 * `InvalidCharacterError`。它**不是**「编码失败」这种可恢复的错误，
 * 而是抛异常 —— 一个「输入中文就崩」的工具是很典型的半成品。
 *
 * Node 里更是连 `btoa` 都没有。因此这里自己在字节层实现：
 * 先把文本按 UTF-8 编成字节，再做 base64。
 *
 * 同理，解码时要先 base64 → 字节 → UTF-8 文本，而不是拼字符串。
 */

/** base64 字母表（标准） */
const STANDARD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** URL 安全变体：`+` → `-`、`/` → `_`（JWT、查询串里用） */
const URLSAFE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * 取字母表。
 *
 * @param urlSafe 是否 URL 安全变体
 * @returns 64 个字符的字母表
 */
function alphabetOf(urlSafe: boolean): string {
  return urlSafe ? URLSAFE_ALPHABET : STANDARD_ALPHABET;
}

/**
 * 字节数组 → base64 文本。
 *
 * @param bytes 字节
 * @param urlSafe 是否 URL 安全变体
 * @returns base64 文本
 */
export function bytesToBase64(bytes: Uint8Array, urlSafe = false): string {
  const alphabet = alphabetOf(urlSafe);
  let output = '';

  // 每 3 字节一组 → 4 个 base64 字符
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1];
    const third = bytes[index + 2];

    output += alphabet[first >> 2];
    output += alphabet[((first & 0b11) << 4) | ((second ?? 0) >> 4)];

    // 不足的字节用 `=` 补齐；URL 安全变体通常省略补齐
    if (second === undefined) {
      output += urlSafe ? '' : '==';
      continue;
    }

    output += alphabet[((second & 0b1111) << 2) | ((third ?? 0) >> 6)];
    if (third === undefined) {
      output += urlSafe ? '' : '=';
      continue;
    }

    output += alphabet[third & 0b111111];
  }

  return output;
}

/**
 * base64 文本 → 字节数组。
 *
 * @param base64 base64 文本
 * @returns 字节；内容非法时返回 null
 */
export function base64ToBytes(base64: string): Uint8Array | null {
  // 先统一成标准字母表：URL 安全的 `-`/`_` 换回来，去掉补齐符与空白
  const normalized = base64
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .replace(/[=]/g, '')
    .replace(/\s+/g, '');

  if (normalized.length === 0) return new Uint8Array(0);

  /*
   * 长度对 4 取余不能是 1：base64 每 4 个字符表示 3 个字节，
   * 而剩下 1 个字符只能表示 6 位 —— 凑不出一个字节，说明输入被截断了。
   * 不做这一步校验的话，下面会算出一个「看起来正常」的短结果。
   */
  if (normalized.length % 4 === 1) return null;

  const lookup: Record<string, number> = {};
  for (let index = 0; index < STANDARD_ALPHABET.length; index += 1) {
    lookup[STANDARD_ALPHABET[index] as string] = index;
  }

  const bytes: number[] = [];

  for (let index = 0; index < normalized.length; index += 4) {
    const chunk = [0, 1, 2, 3].map((offset) => {
      const char = normalized[index + offset];
      return char === undefined ? null : (lookup[char] ?? null);
    });

    // 出现字母表以外的字符 → 不是合法的 base64
    if (chunk.some((value, offset) => value === null && normalized[index + offset] !== undefined)) {
      return null;
    }

    /*
     * 用 `typeof x === 'number'` 收窄，而不是 `!== null`：
     * 数组下标访问的结果是 `T | undefined`，只排除 null 挡不住 undefined。
     */
    const a = chunk[0] ?? 0;
    const b = chunk[1] ?? 0;
    const c = chunk[2];
    const d = chunk[3];

    bytes.push((a << 2) | (b >> 4));
    if (typeof c === 'number') bytes.push(((b & 0b1111) << 4) | (c >> 2));
    if (typeof c === 'number' && typeof d === 'number') bytes.push(((c & 0b11) << 6) | d);
  }

  return Uint8Array.from(bytes);
}

/**
 * 文本 → base64。
 *
 * @param text 任意文本（含中文、emoji）
 * @param options 选项
 * @returns base64 文本
 */
export function encodeBase64(text: string, options: { urlSafe?: boolean } = {}): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes, options.urlSafe === true);
}

/** 解码结果 */
export type DecodeResult = { ok: true; value: string } | { ok: false; error: string };

/**
 * base64 → 文本。
 *
 * @param base64 base64 文本
 * @param options 选项
 * @returns 解码结果
 */
export function decodeBase64(base64: string, options: { urlSafe?: boolean } = {}): DecodeResult {
  void options;

  if (!base64.trim()) return { ok: true, value: '' };

  const bytes = base64ToBytes(base64);
  if (!bytes) {
    return { ok: false, error: '不是合法的 Base64（含无效字符或长度不符）' };
  }

  try {
    /*
     * `fatal: true` 是关键：默认的替换模式会把非法字节悄悄变成 U+FFFD（），
     * 于是「解码出来的是一串乱码」看起来像是原文有问题 ——
     * 而真实原因可能是用户拿粘贴串时少复制了几位。
     */
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { ok: true, value };
  } catch {
    return { ok: false, error: 'Base64 合法，但解出的字节不是合法的 UTF-8 文本' };
  }
}
