import { countWords } from '../markdown/plain-text';

/**
 * 文本统计：字数 / 词频 / 行数。
 *
 * ## 为什么「字数」要给三个数
 *
 * 「这篇文章多少字」在不同场景下答案不同：
 * - **投稿、作业**通常按「字符数（含标点）」；
 * - **排版**关心「不含空格的字符数」；
 * - **中英混排**时「词数」才有意义（中文没有词边界）。
 *
 * 只给一个数字必然有人觉得不对，因此把三个都列出来，
 * 而不是替用户挑一个「标准答案」。
 */

/** CJK 字符（中日韩统一表意文字 + 扩展 A + 兼容区 + 假名 + 谚文） */
const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;

/** 词频条目 */
export interface WordFrequency {
  word: string;
  count: number;
}

/** 统计结果 */
export interface TextStats {
  /** 字符数（含空白） */
  chars: number;
  /** 字符数（不含空白） */
  charsNoSpace: number;
  /** 词数：CJK 按字符、拉丁按单词（与笔记模块同一口径） */
  words: number;
  /** 其中 CJK 字符数 */
  cjkChars: number;
  /** 行数 */
  lines: number;
  /** 段落数（被空行分隔的块） */
  paragraphs: number;
  /** 预估阅读时长（分钟，不足一分钟按一分钟） */
  readingMinutes: number;
  /** 词频（拉丁词 + CJK 单字，按出现次数倒序，最多 20 条） */
  topWords: WordFrequency[];
}

/** 词频最多列几条 */
const MAX_TOP_WORDS = 20;

/** 阅读速度（字/分钟）。中文阅读的常见估计值在 300~500，取中间偏保守 */
const READING_SPEED = 400;

/**
 * 统计文本。
 *
 * @param text 任意文本
 * @returns 统计结果
 */
export function analyzeText(text: string): TextStats {
  if (!text) {
    return {
      chars: 0,
      charsNoSpace: 0,
      words: 0,
      cjkChars: 0,
      lines: 0,
      paragraphs: 0,
      readingMinutes: 0,
      topWords: [],
    };
  }

  let cjkChars = 0;
  /** 词频原始计数 */
  const frequency = new Map<string, number>();
  /** 连续的拉丁字母/数字缓冲 */
  let latinBuffer = '';

  /**
   * 收尾一个拉丁词。
   */
  const flushLatin = (): void => {
    if (latinBuffer.length === 0) return;

    // 全大写（如 API）与全小写视为同一个词；纯数字不参与词频
    // （统计一堆数字的出现次数对写作者没有意义）
    if (!/^\d+$/.test(latinBuffer)) {
      const word = latinBuffer.toLowerCase();
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
    latinBuffer = '';
  };

  for (const char of text) {
    if (CJK.test(char)) {
      flushLatin();
      cjkChars += 1;
      /*
       * CJK **按字**做词频，而不是按词。
       *
       * 中文没有空格分词，不做分词就得不到词；而引入一个分词库
       * 对「字数统计」这个工具来说太重了。按字统计虽然不是「词频」，
       * 但它给出的信息（哪些字用得最多）对写作者仍然有用 ——
       * 关键是界面上要说清这是「单字频次」，不能叫「词频」。
       */
      frequency.set(char, (frequency.get(char) ?? 0) + 1);
      continue;
    }

    if (/[A-Za-z0-9']/.test(char)) {
      latinBuffer += char;
      continue;
    }

    flushLatin();
  }
  flushLatin();

  const paragraphs = text
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean).length;

  return {
    chars: [...text].length,
    charsNoSpace: [...text.replace(/\s/g, '')].length,
    words: countWords(text),
    cjkChars,
    lines: text.split('\n').length,
    paragraphs,
    readingMinutes: Math.max(1, Math.ceil(countWords(text) / READING_SPEED)),
    topWords: [...frequency.entries()]
      .map(([word, count]) => ({ word, count }))
      .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
      .slice(0, MAX_TOP_WORDS),
  };
}
