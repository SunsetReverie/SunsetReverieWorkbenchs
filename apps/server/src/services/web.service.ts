import { extractReadableText, parseHtmlMeta, sliceHead } from '@workbench/core';
import { ERROR_CODES } from '@workbench/shared';
import { AppError } from '../lib/errors';
import { safeFetch } from '../lib/safe-fetch';

/**
 * 读取网页正文（供 AI 使用）。
 *
 * ## 这个文件的位置很关键
 *
 * 它处在「**第三方内容进入模型上下文**」的入口上 ——
 * 威胁模型里风险最高的一条路径。三件事必须在这里做对：
 *
 * 1. **抓取走 `lib/safe-fetch.ts`**，不自己实现。SSRF 防护必须是唯一一份，
 *    否则第二个入口迟早会漏掉某一环。
 * 2. **正文提取走 core 的 `extractReadableText`**（纯函数、有测试）。
 *    它去掉脚本/样式/注释/隐藏元素与不可见字符 ——
 *    目的不是「防住注入」（防不住），而是**让用户看不见的内容难以藏身**。
 * 3. **正文按字符数截断**。模型上下文是有限且昂贵的资源，
 *    一个几百万字的页面既进不去也没有价值。
 *
 * > ⚠️ 这里**不做**「判断内容是否包含注入指令」这种事。
 * > 那类判断既不可靠又容易被绕过，还会给人「已经防住了」的错觉。
 * > 真正的边界在别处：内容被标注为数据，且写操作必须用户确认。
 */

/**
 * 单页正文的字节上限。
 *
 * 比元数据抓取（512 KB）宽松：正文确实可能很长。
 * 但也不能无限 —— 用流式读取在上限处停下，不把整个响应体读进内存。
 */
const MAX_BYTES = 1536 * 1024;

/** 交给模型的正文长度上限（字符） */
const MAX_CHARS = 20_000;

/** 只接受网页与纯文本 */
const ACCEPT = /text\/html|application\/xhtml|text\/plain/i;

/** 读取结果 */
export interface FetchedPage {
  /** 最终地址（跟随跳转之后） */
  url: string;
  /** 展示用域名 */
  domain: string;
  /** 页面标题 */
  title: string;
  /** 提取出的正文 */
  text: string;
  /** 实际读取的字节数 */
  bytes: number;
  /** 是否因为过长而截断 */
  truncated: boolean;
}

/**
 * 读取一个网址的正文。
 *
 * @param rawUrl 目标地址
 * @returns 页面信息与正文
 * @throws AppError 地址不被允许 / 抓取失败 / 没有可读正文
 */
export async function fetchReadablePage(rawUrl: string): Promise<FetchedPage> {
  const page = await safeFetch(rawUrl, { maxBytes: MAX_BYTES, accept: ACCEPT });

  const title = parseHtmlMeta(sliceHead(page.text), page.url).title || page.domain;
  const text = extractReadableText(page.text, MAX_CHARS);

  if (!text.trim()) {
    /*
     * 空正文要明确报错，而不是回给模型一段空字符串。
     *
     * 「返回空」会让模型以为「页面里没有相关内容」，于是它可能
     * 编造内容或反复重试。而真实原因通常是这个页面靠 JS 渲染、
     * 或者干脆是个二进制文件 —— 那是**根本读不到**，不是「没有」。
     */
    throw new AppError(
      ERROR_CODES.FETCH_META_FAILED,
      '这个页面没有可读正文（可能需要浏览器渲染，或不是网页）',
    );
  }

  return {
    url: page.url,
    domain: page.domain,
    title,
    text,
    bytes: page.bytes,
    truncated: text.length >= MAX_CHARS,
  };
}
