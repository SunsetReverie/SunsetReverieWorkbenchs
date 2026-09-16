/**
 * JSON 格式化 / 压缩。
 *
 * ## 为什么错误提示要带行列号
 *
 * `JSON.parse` 抛出的文案各引擎不同（V8 给的是 `... at position 137`），
 * 而用户在编辑器里数不出第 137 个字符是哪一个。把 position 换算成
 * 「第几行第几列」才是能直接用的信息 —— 这是这个工具存在的全部意义，
 * 否则用户不如直接用浏览器的控制台。
 */

/** 格式化结果 */
export type JsonResult =
  | {
      ok: true;
      value: string;
      /** 键与值的估算数量（用于给出「这份 JSON 有多大」的直观感受） */
      keys: number;
      /** 压缩后的字节数（UTF-8） */
      bytes: number;
    }
  | {
      ok: false;
      /** 面向用户的错误说明（含行列号） */
      error: string;
      /** 出错位置（字符下标），拿不到时为 null */
      position: number | null;
    };

/**
 * 把字符下标换算成行列号。
 *
 * @param source 原文
 * @param position 字符下标
 * @returns 行列号（均从 1 开始）
 */
function toLineColumn(source: string, position: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, position));
  const lines = before.split('\n');

  return {
    line: lines.length,
    // 列从 1 开始，且要数上「当前这一行已有的字符」
    column: (lines[lines.length - 1]?.length ?? 0) + 1,
  };
}

/**
 * 从引擎的错误文案里抠出字符下标（尽力而为）。
 *
 * ⚠️ **不能只靠它。** 各引擎的文案格式一直在变：老版 V8 给
 * `... in JSON at position 137`，而 Node 24 / 新版 Chrome 改成带一段
 * 输入片段的形式、**不再包含 position**。依赖它等于依赖实现细节。
 *
 * 因此它只是第一选择，拿不到时退化到 `findSyntaxError`。
 *
 * @param message 原始错误文案
 * @returns 字符下标；拿不到为 null
 */
function extractPosition(message: string): number | null {
  const matched = /position\s+(\d+)/i.exec(message);
  if (!matched?.[1]) return null;

  const value = Number.parseInt(matched[1], 10);
  return Number.isFinite(value) ? value : null;
}

/* ==================== 语法错误定位 ==================== */

/** 扫描结果 */
type ScanResult = { ok: true; next: number } | { ok: false; at: number };

/**
 * 跳过空白。
 *
 * @param source 原文
 * @param start 起始下标
 * @returns 第一个非空白字符的下标
 */
function skipWhitespace(source: string, start: number): number {
  let index = start;
  while (index < source.length && /[\s]/.test(source[index] as string)) index += 1;
  return index;
}

/**
 * 扫描一个字符串字面量。
 *
 * @param source 原文
 * @param start `"` 的下标
 * @returns 扫描结果
 */
function scanString(source: string, start: number): ScanResult {
  let index = start + 1;

  while (index < source.length) {
    const char = source[index];

    if (char === '\\') {
      index += 2;
      continue;
    }

    if (char === '"') return { ok: true, next: index + 1 };
    // 字符串里出现裸换行同样是非法的（JSON 不允许跨行字符串）
    if (char === '\n') return { ok: false, at: index };

    index += 1;
  }

  // 一直没遇到收尾的引号
  return { ok: false, at: start };
}

/**
 * 扫描一个数字。
 *
 * @param source 原文
 * @param start 起始下标
 * @returns 扫描结果
 */
function scanNumber(source: string, start: number): ScanResult {
  const matched = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(source.slice(start));

  // 匹配不上说明写成了 `01`、`1.` 这类非法形态
  return matched ? { ok: true, next: start + matched[0].length } : { ok: false, at: start };
}

/**
 * 扫描一个值。
 *
 * @param source 原文
 * @param start 起始下标
 * @returns 扫描结果
 */
function scanValue(source: string, start: number): ScanResult {
  const index = skipWhitespace(source, start);
  const char = source[index];

  if (char === undefined) return { ok: false, at: index };

  if (char === '{') return scanObject(source, index);
  if (char === '[') return scanArray(source, index);
  if (char === '"') return scanString(source, index);
  if (source.startsWith('true', index)) return { ok: true, next: index + 4 };
  if (source.startsWith('false', index)) return { ok: true, next: index + 5 };
  if (source.startsWith('null', index)) return { ok: true, next: index + 4 };
  if (char === '-' || /[0-9]/.test(char)) return scanNumber(source, index);

  return { ok: false, at: index };
}

/**
 * 扫描一个对象。
 *
 * @param source 原文
 * @param start `{` 的下标
 * @returns 扫描结果
 */
function scanObject(source: string, start: number): ScanResult {
  let index = skipWhitespace(source, start + 1);

  if (source[index] === '}') return { ok: true, next: index + 1 };

  for (;;) {
    index = skipWhitespace(source, index);
    if (source[index] !== '"') return { ok: false, at: index };

    const key = scanString(source, index);
    if (!key.ok) return key;
    index = skipWhitespace(source, key.next);

    if (source[index] !== ':') return { ok: false, at: index };
    index = skipWhitespace(source, index + 1);

    const value = scanValue(source, index);
    if (!value.ok) return value;
    index = skipWhitespace(source, value.next);

    const char = source[index];
    if (char === '}') return { ok: true, next: index + 1 };
    // 逗号后面必须还有内容 —— 尾随逗号会在这里被抓到
    if (char !== ',') return { ok: false, at: index };

    index += 1;
  }
}

/**
 * 扫描一个数组。
 *
 * @param source 原文
 * @param start `[` 的下标
 * @returns 扫描结果
 */
function scanArray(source: string, start: number): ScanResult {
  let index = skipWhitespace(source, start + 1);

  if (source[index] === ']') return { ok: true, next: index + 1 };

  for (;;) {
    const value = scanValue(source, index);
    if (!value.ok) return value;

    index = skipWhitespace(source, value.next);

    const char = source[index];
    if (char === ']') return { ok: true, next: index + 1 };
    if (char !== ',') return { ok: false, at: index };

    index += 1;
  }
}

/**
 * 找出第一个语法错误的位置。
 *
 * ## 它为什么可以存在
 *
 * ⚠️ **只在 `JSON.parse` 已经判定失败之后才被调用。**
 * 因此它**永远不会**把合法的 JSON 判成非法 —— 那才是真正危险的方向
 * （拿一个手写校验器去否决引擎的结论，迟早会在某个合法边界上翻车）。
 * 它的结论只用来回答「错在哪」，最坏情况是位置指得不准。
 *
 * @param source 原文
 * @returns 字符下标；扫不出问题时返回 null
 */
function findSyntaxError(source: string): number | null {
  const result = scanValue(source, 0);
  if (!result.ok) return result.at;

  // 值之后只允许空白：`{} {}` 这类多余内容要能指出来
  const rest = skipWhitespace(source, result.next);
  return rest < source.length ? rest : null;
}

/**
 * 统计 JSON 里的键数量。
 *
 * 不用 `JSON.parse` 之后递归（那要先成功解析），而是在已经解析出来的
 * 值上遍历 —— 因此它只在成功路径上被调用。
 *
 * @param value 已解析的值
 * @returns 键数量（数组元素与对象键都算）
 */
function countKeys(value: unknown): number {
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + countKeys(item), value.length);
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.reduce<number>((sum, [, item]) => sum + countKeys(item), entries.length);
  }

  return 0;
}

/**
 * UTF-8 字节数。
 *
 * 用 `TextEncoder` 而不是 `value.length`：后者数的是 UTF-16 码元，
 * 一个中文算 1 而实际占 3 字节 —— 在「压缩后多大」这种场景下会差出好几倍。
 *
 * @param text 文本
 * @returns 字节数
 */
function utf8Bytes(text: string): number {
  const encoder = new TextEncoder();
  return encoder.encode(text).length;
}

/**
 * 解析 JSON 并在成功时给出统计。
 *
 * @param input 源文本
 * @returns 解析结果
 */
function parse(input: string): { ok: true; value: unknown } | Extract<JsonResult, { ok: false }> {
  if (!input.trim()) {
    return { ok: false, error: '内容为空', position: null };
  }

  try {
    return { ok: true, value: JSON.parse(input) as unknown };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'JSON 解析失败';

    // 先从引擎文案里找位置；找不到就自己扫一遍
    const position = extractPosition(message) ?? findSyntaxError(input);

    if (position === null) {
      return { ok: false, error: message, position: null };
    }

    const { line, column } = toLineColumn(input, position);
    // 原始文案各引擎不同且偏底层，这里给一句人能直接用的
    return { ok: false, error: `第 ${line} 行第 ${column} 列附近有语法错误`, position };
  }
}

/**
 * 格式化 JSON。
 *
 * @param input 源文本
 * @param indent 缩进空格数（2 / 4 / 0 表示压缩）
 * @returns 格式化结果
 */
export function formatJson(input: string, indent = 2): JsonResult {
  const parsed = parse(input);
  if (!parsed.ok) return parsed;

  const value =
    indent > 0 ? JSON.stringify(parsed.value, null, indent) : JSON.stringify(parsed.value);

  return {
    ok: true,
    value,
    keys: countKeys(parsed.value),
    bytes: utf8Bytes(value),
  };
}

/**
 * 压缩 JSON（去掉所有可省的空白）。
 *
 * 注意它**不改变语义**：不做键排序、不删空值、不做类型转换。
 * 一个「顺手优化」过的压缩工具会让人不敢用它处理配置。
 *
 * @param input 源文本
 * @returns 压缩结果
 */
export function minifyJson(input: string): JsonResult {
  return formatJson(input, 0);
}

/**
 * 校验 JSON 是否合法。
 *
 * @param input 源文本
 * @returns 合法时返回 null，否则返回错误说明
 */
export function validateJson(input: string): string | null {
  const parsed = parse(input);
  return parsed.ok ? null : parsed.error;
}
