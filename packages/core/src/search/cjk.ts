/**
 * 中文全文检索的分词预处理。
 *
 * 背景：SQLite FTS5 内置的 `unicode61` 分词器会把一整串连续中文当作**单个词元**，
 * 于是「个人工作台」入库后，搜「工作台」匹配不到。
 *
 * 方案：写入与查询**两侧都做逐字切分**（`个人工作台` → `个 人 工 作 台`），
 * 查询时用 FTS5 短语语法匹配，即可实现任意长度的中文子串查询。
 * 好处是零外部依赖（不需要 ICU 扩展），代价是索引体积略大 —— 个人数据量下可忽略。
 *
 * 备选方案是 `tokenize = 'trigram'`，但它要求查询词 ≥ 3 字符，
 * 而中文双字词（「笔记」「周报」）很常见，因此不作首选。
 */

/** CJK 及日韩文字范围（这些字符需要逐字切分） */
const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * 判断单个字符是否为 CJK 字符。
 *
 * @param char 长度为 1 的字符
 * @returns 是否为需要逐字切分的字符
 */
export function isCjkChar(char: string): boolean {
  return CJK_PATTERN.test(char);
}

/**
 * 为 FTS5 索引/查询做分词预处理。
 *
 * 把 CJK 字符逐字用空格隔开，非 CJK 内容原样保留并压缩多余空白。
 *
 * @param input 原始文本（标题或正文）
 * @returns 切分后的文本；输入为空时返回空串
 *
 * @example
 * segmentForFts('个人工作台 v2')      // => '个 人 工 作 台 v2'
 * segmentForFts('Vue 3 响应式')        // => 'Vue 3 响 应 式'
 */
export function segmentForFts(input: string): string {
  if (!input) return '';

  let output = '';
  for (const char of input) {
    output += isCjkChar(char) ? `${char} ` : char;
  }
  return output.replace(/\s+/g, ' ').trim();
}

/**
 * 把用户查询词转换为 FTS5 的 MATCH 表达式。
 *
 * 多字中文会被包成短语（`"个 人 工 作"`），保证「工作台」不会匹配到
 * 「台工」这种乱序结果；含特殊字符时同样安全，因为整体加了引号。
 *
 * @param keyword 用户输入的原始关键词
 * @returns 可直接用于 `MATCH ?` 的表达式；关键词为空时返回空串（调用方应跳过查询）
 */
export function toFtsMatchExpression(keyword: string): string {
  const segmented = segmentForFts(keyword.trim());
  if (!segmented) return '';

  // 双引号转义为两个双引号（FTS5 短语字符串的转义规则）
  const escaped = segmented.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * 生成用于高亮展示的摘要片段。
 *
 * 这里刻意不依赖 FTS5 的 `snippet()` 函数：它需要数据库连接，
 * 而摘要在前端与单测里也可能要用。做法是简单的关键词定位 + 截取。
 *
 * @param content 原始正文
 * @param keyword 关键词
 * @param radius 关键词两侧保留的字符数，默认 40
 * @returns 含省略号的摘要；找不到关键词时返回正文开头
 */
export function buildExcerpt(content: string, keyword: string, radius = 40): string {
  const text = content.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  const index = keyword ? text.toLowerCase().indexOf(keyword.toLowerCase()) : -1;
  if (index < 0) {
    return text.length <= radius * 2 ? text : `${text.slice(0, radius * 2)}…`;
  }

  const start = Math.max(0, index - radius);
  const end = Math.min(text.length, index + keyword.length + radius);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}
