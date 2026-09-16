/**
 * `Range` 请求头解析（RFC 7233 的子集）。
 *
 * 图片与 PDF 预览要用到它：浏览器拖动进度条、翻页时都会发 `Range`，
 * 服务端不回 206 就只能整份重传。这类「偏移量计算」是差一错误的经典高发区，
 * 因此抽成纯函数并穷举边界。
 *
 * 三种结果必须能区分开，因为对它们的**响应不同**：
 * - `full`：没有 Range 或无法理解 → 回 200 + 完整内容（RFC 允许忽略）
 * - `partial`：可满足 → 回 206 + 该区间
 * - `unsatisfiable`：语法正确但要不到（如起点越界）→ 回 416
 */

/** 解析结果 */
export type ByteRangeResult =
  { kind: 'full' } | { kind: 'partial'; start: number; end: number } | { kind: 'unsatisfiable' };

/**
 * 解析 Range 头。
 *
 * 刻意**不支持多区间**（`bytes=0-1,5-6`）：多区间的响应体是
 * `multipart/byteranges`，拼接与边界生成都容易出错，
 * 而我们的场景（图片 / PDF 预览）从来只请求单区间。
 * 遇到多区间时返回 `full` —— 这是 RFC 明确允许的降级方式。
 *
 * @param header Range 头的值（可能为 undefined）
 * @param size 资源总字节数
 * @returns 解析结果
 *
 * @example
 * parseByteRange('bytes=0-99', 1000);  // => { kind: 'partial', start: 0, end: 99 }
 * parseByteRange('bytes=-100', 1000);  // => { kind: 'partial', start: 900, end: 999 }
 * parseByteRange('bytes=2000-', 1000); // => { kind: 'unsatisfiable' }
 * parseByteRange(undefined, 1000);     // => { kind: 'full' }
 */
export function parseByteRange(header: string | undefined | null, size: number): ByteRangeResult {
  if (!header) return { kind: 'full' };

  const trimmed = header.trim();
  if (!trimmed.toLowerCase().startsWith('bytes=')) return { kind: 'full' };

  const spec = trimmed.slice('bytes='.length).trim();

  // 多区间：本实现不支持，按 RFC 允许的方式忽略整个 Range
  if (spec.includes(',')) return { kind: 'full' };

  const match = spec.match(/^(\d*)-(\d*)$/);
  // 语法非法 → 忽略 Range（而不是 416）：416 只用于「语法正确但要不到」
  if (!match) return { kind: 'full' };

  const [, rawStart = '', rawEnd = ''] = match;

  // `-` 两侧都空（`bytes=-`）属于语法非法
  if (rawStart === '' && rawEnd === '') return { kind: 'full' };

  // 空资源：任何区间都无法满足
  if (size <= 0) return { kind: 'unsatisfiable' };

  // 后缀形式 `bytes=-500`：最后 500 字节
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    // `bytes=-0` 要 0 个字节，无法满足
    if (suffix === 0) return { kind: 'unsatisfiable' };
    // 后缀比总长还大时，返回整个资源（RFC 明确规定）
    const start = Math.max(0, size - suffix);
    return { kind: 'partial', start, end: size - 1 };
  }

  const start = Number(rawStart);

  // 起点越界 → 416
  if (start >= size) return { kind: 'unsatisfiable' };

  // `bytes=100-`：从起点到结尾
  if (rawEnd === '') return { kind: 'partial', start, end: size - 1 };

  const end = Number(rawEnd);

  // 终点早于起点 → 无法满足
  if (end < start) return { kind: 'unsatisfiable' };

  // 终点越界要**夹紧**而不是拒绝：RFC 允许服务端返回可用的那一段
  return { kind: 'partial', start, end: Math.min(end, size - 1) };
}

/**
 * 构造 `Content-Range` 响应头的值。
 *
 * @param start 起始字节
 * @param end 结束字节（含）
 * @param size 资源总字节数
 * @returns 形如 `bytes 0-99/1000` 的头值
 */
export function formatContentRange(start: number, end: number, size: number): string {
  return `bytes ${start}-${end}/${size}`;
}

/**
 * 构造 416 响应的 `Content-Range`（语义是「资源总长多少」，范围部分用星号占位）。
 *
 * ⚠️ 这里刻意不在文档注释里写出该头的字面形态：
 * 它的范围部分是「星号紧跟斜杠」，而那两个字符连在一起会**提前终止块注释**，
 * 注释后面的内容会变成代码。示范一个头部格式反而把文件搞成语法错误，
 * 这种坑不值得再踩第二次。
 *
 * @param size 资源总字节数
 * @returns 可直接写入响应头的字符串
 */
export function formatUnsatisfiedRange(size: number): string {
  return `bytes */${size}`;
}
