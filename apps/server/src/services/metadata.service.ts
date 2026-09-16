import { parseHtmlMeta, sliceHead } from '@workbench/core';
import type { BookmarkMeta } from '@workbench/shared';
import { safeFetch } from '../lib/safe-fetch';

/**
 * 网页元数据抓取。
 *
 * SSRF 防护**不在这里** —— 它在 `lib/safe-fetch.ts`，是那份唯一实现
 * 的第一个调用点。这个文件只负责「拿到 head 之后怎么解析成元数据」。
 *
 * 拆开的理由：防护有五个环节（协议、IP 字面量、DNS、逐跳跳转、体积与超时），
 * 而「怎么解析标题」与它们毫无关系。混在一起时，第二个调用点
 * （AI 读取网页）会倾向于抄一份 —— 而抄漏某一环不会报错，
 * 只会让某个入口变成敞开的门。
 */

/** 元数据只需要 head：512 KB 足够，再多就是浪费 */
const MAX_BYTES = 512 * 1024;

/** 只接受网页与纯文本 */
const ACCEPT = /text\/html|application\/xhtml|text\/plain/i;

/**
 * 抓取网页元数据。
 *
 * 任何失败都**不抛给调用方去阻塞业务** —— 但预抓取接口需要把失败原因告诉用户，
 * 所以这里仍然抛 AppError，由调用方决定是否降级（创建收藏时会吞掉错误）。
 *
 * @param rawUrl 目标地址
 * @returns 抓取到的元数据（标题为空时回退为域名）
 * @throws AppError 地址不被允许 / 抓取失败
 */
export async function fetchPageMeta(rawUrl: string): Promise<BookmarkMeta> {
  const result = await safeFetch(rawUrl, {
    maxBytes: MAX_BYTES,
    accept: ACCEPT,
    // 元数据只在 head 里，拿到 </head> 就没必要继续了
    stopAfter: (text) => text.toLowerCase().includes('</head>'),
  });

  const meta = parseHtmlMeta(sliceHead(result.text), result.url);

  return {
    url: result.url,
    domain: result.domain,
    // 标题为空时用域名兜底：空标题的收藏卡片在列表里完全无法辨认
    title: meta.title || result.domain,
    description: meta.description,
    faviconUrl: meta.faviconUrl,
  };
}
