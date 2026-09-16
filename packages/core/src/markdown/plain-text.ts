import { isCjkChar } from '../search/cjk';

/**
 * Markdown → 纯文本，以及字数统计。
 *
 * 这两件事放在 core（纯函数）而不是前端或路由里，原因：
 * - `excerpt` 在**保存时**由服务端计算并落库（列表与搜索结果都要用），
 *   若前端也算一遍，两处口径迟早不一致；
 * - 字数会显示在列表上（「1.2k 字」），口径必须与摘要一致。
 *
 * 刻意**不引入 Markdown 解析器**：这里只需要「去掉标记、留下文字」，
 * 不需要完整 AST。正则足够且零依赖 —— 解析器是前端渲染预览时才需要的重量级依赖。
 */

/** 代码块围栏（``` 或 ~~~，允许带语言标识） */
const CODE_FENCE = /```[\s\S]*?```|~~~[\s\S]*?~~~/g;

/** 行内代码 */
const INLINE_CODE = /`([^`]*)`/g;

/** 图片：保留 alt 文本，丢掉地址 */
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;

/** 链接：保留文字，丢掉地址 */
const LINK = /\[([^\]]*)\]\([^)]*\)/g;

/** 自动链接 <https://…> */
const AUTOLINK = /<((?:https?|mailto):[^>]+)>/g;

/** HTML 标签 */
const HTML_TAG = /<\/?[a-z][^>]*>/gi;

/** 强调、删除线等行内标记 */
const EMPHASIS = /(\*\*|__|\*|_|~~)/g;

/**
 * 行首标记：标题 #、引用 >、无序列表符号（减号 / 星号 / 加号）、有序列表序号。
 *
 * 注意注释里不要写出「星号紧跟斜杠」的字面组合 —— 那会提前闭合块注释。
 */
const LINE_PREFIX = /^[ \t]*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+)/gm;

/** 分隔线 */
const HORIZONTAL_RULE = /^[ \t]*(?:[-*_]\s*){3,}$/gm;

/** 表格分隔行 |---|---| */
const TABLE_DIVIDER = /^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm;

/**
 * 把 Markdown 转为纯文本。
 *
 * 用于生成 `excerpt` 与字数统计。**不保证语义完整**：
 * 目标是「读起来像正文」，而不是可逆的解析。
 *
 * @param markdown Markdown 源文本
 * @returns 压平后的纯文本（多余空白已折叠）
 *
 * @example
 * toPlainText('# 标题\n\n**重点**内容 [链接](https://x.com)')
 * // => '标题 重点内容 链接'
 */
export function toPlainText(markdown: string): string {
  if (!markdown) return '';

  return (
    markdown
      .replace(CODE_FENCE, ' ')
      .replace(IMAGE, '$1')
      .replace(LINK, '$1')
      .replace(AUTOLINK, '$1')
      .replace(INLINE_CODE, '$1')
      .replace(HTML_TAG, ' ')
      .replace(TABLE_DIVIDER, ' ')
      .replace(HORIZONTAL_RULE, ' ')
      .replace(LINE_PREFIX, '')
      .replace(EMPHASIS, '')
      // 表格竖线：保留单元格文字，去掉分隔符
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * 统计字数。
 *
 * 口径（与设计稿的「1.2k 字」一致）：
 * - **CJK 按字符计数**（中文没有词边界，按词算不合理）；
 * - 拉丁文按**单词**计数（连续字母/数字算一个词）；
 * - 标点、空白不计。
 *
 * @param text 纯文本（建议先经 `toPlainText`）
 * @returns 字数
 */
export function countWords(text: string): number {
  if (!text) return 0;

  let cjk = 0;
  // 去掉 CJK 后再数拉丁词，避免中英混排时同一段被数两次
  let latinSource = '';

  for (const char of text) {
    if (isCjkChar(char)) {
      cjk += 1;
      latinSource += ' ';
    } else {
      latinSource += char;
    }
  }

  const latin = latinSource.split(/[^A-Za-z0-9]+/).filter(Boolean).length;
  return cjk + latin;
}

/**
 * 生成列表用的摘要。
 *
 * @param markdown Markdown 源文本
 * @param maxLength 最大长度（按字符），超出截断并加省略号
 * @returns 摘要文本
 */
export function buildExcerptFromMarkdown(markdown: string, maxLength = 120): string {
  const text = toPlainText(markdown);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}…`;
}
