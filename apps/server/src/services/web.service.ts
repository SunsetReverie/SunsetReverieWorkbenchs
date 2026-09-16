import { extractReadableText, parseHtmlMeta, sliceHead } from '@workbench/core';
import { ERROR_CODES } from '@workbench/shared';
import { AppError } from '../lib/errors';
import { scopeKeyOf, urlScopeKey } from '../lib/ai/url-key';
import { ulid } from '../lib/ulid';
import * as aiRepo from '../repositories/ai.repo';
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

/**
 * 正文缓存的有效期。
 *
 * 5 分钟是刻意的短：会话内的追问通常就发生在几分钟内，而超过之后
 * 「这一页现在是什么」比「省一次请求」更有价值 ——
 * 缓存一旦让人觉得「读到的可能不是最新的」，它的信任成本就超过了它省下的时间。
 */
export const PAGE_CACHE_TTL_MS = 5 * 60 * 1000;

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
  /**
   * 是否来自本次会话的缓存（**没有**再访问该站点）。
   *
   * 必须如实告诉用户：缓存不可见就会变成「它怎么读到的是旧内容」
   * 这类无法归因的问题。
   */
  fromCache: boolean;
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
    fromCache: false,
  };
}

/** 读取选项 */
export interface ReadablePageOptions {
  /** 所属会话：缓存按会话隔离 */
  sessionId: string;
  /**
   * 当前时间（毫秒）。
   *
   * 可注入是为了能测「缓存过期」——否则只能真的等 5 分钟。
   * 与 core 里 `formatRelativeTime(timestamp, now)` 的做法一致。
   */
  now?: number;
}

/**
 * 读取一个网址的正文（**优先用本次会话的缓存**）。
 *
 * ## 缓存的价值其实来自我们自己的截断
 *
 * 上下文预算远小于一页正文，因此长对话里早先的工具结果会被
 * `truncateMessages` 丢掉。模型想追问同一页的细节时，唯一的办法是重读那个地址 ——
 * 批准记忆让这次重读不再询问用户，但仍然会重新抓一遍。
 * 这里把那一遍也省掉（并且顺带避免反复打扰目标站点）。
 *
 * ## 缓存命中时**不做任何网络操作**
 *
 * 键是用纯函数 `normalizeUrl` 算出来的，不是先解析 DNS 再判断 ——
 * 否则「命中缓存」连一次 DNS 查询都省不下来，就没什么意义了。
 *
 * @param rawUrl 目标地址
 * @param options 读取选项
 * @returns 页面信息与正文
 * @throws AppError 地址不被允许 / 抓取失败 / 没有可读正文
 */
export async function getReadablePage(
  rawUrl: string,
  options: ReadablePageOptions,
): Promise<FetchedPage> {
  const now = options.now ?? Date.now();
  const scope = scopeKeyOf(rawUrl);

  // 地址非法时不查缓存，直接交给 fetchReadablePage 抛出与原来一致的错误
  if (scope) {
    const cached = aiRepo.findWebPageCache(options.sessionId, scope.key, now);
    if (cached) {
      return {
        url: cached.finalUrl,
        domain: cached.domain,
        title: cached.title,
        text: cached.content,
        // 缓存里没有记录当时的字节数：它是「抓取过程」的度量，
        // 而这里返回的是「读取结果」。填 0 而不是编一个数字
        bytes: 0,
        truncated: cached.truncated,
        fromCache: true,
      };
    }
  }

  const page = await fetchReadablePage(rawUrl);

  // 抓到了才缓存；抓不到不缓存（否则一次临时故障会被记住 5 分钟）
  if (scope) {
    aiRepo.deleteExpiredWebPageCache(now);
    aiRepo.upsertWebPageCache({
      id: ulid(),
      url: scope.url,
      urlHash: scope.key,
      sessionId: options.sessionId,
      title: page.title,
      finalUrl: page.url,
      domain: page.domain,
      content: page.text,
      truncated: page.truncated,
      fetchedAt: now,
      expiresAt: now + PAGE_CACHE_TTL_MS,
    });
  }

  return page;
}

/**
 * 清掉某个地址的缓存（撤销授权时调用）。
 *
 * 「撤销」的语义是**忘掉关于这个地址的一切** ——
 * 留着正文等着被下次复用，会让这个语义变得含糊。
 *
 * @param sessionId 会话 id
 * @param rawUrl 地址（与批准时同一个口径）
 */
export function clearPageCache(sessionId: string, rawUrl: string): void {
  const scope = scopeKeyOf(rawUrl);
  if (!scope) return;
  aiRepo.deleteWebPageCache(sessionId, urlScopeKey(scope.url));
}
