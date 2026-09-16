import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlockedAddress, normalizeUrl, parseHtmlMeta, sliceHead } from '@workbench/core';
import { ERROR_CODES, type BookmarkMeta } from '@workbench/shared';
import { AppError } from '../lib/errors';

/**
 * 网页元数据抓取。
 *
 * 这是全项目**唯一**由服务端主动向外发起请求的地方，因此也是唯一的 SSRF 攻击面：
 * 不加限制的话，`http://127.0.0.1:3000/api/v1/notes` 会被本机服务「替用户」请求一次，
 * 而用户可能只是从一个不可信的页面里复制了这个地址。
 *
 * 防护措施（对应 docs/工程规范与交付.md §5 第 7 条）：
 * 1. 仅允许 http/https；
 * 2. 解析 DNS 后拒绝私网 / 回环 / 保留地址；
 * 3. **手动处理跳转**并逐跳重新校验（跟随跳转是最常见的绕过手法）；
 * 4. 8 秒超时、512 KB 体积上限、只读到 `</head>`。
 */

/** 超时（毫秒） */
const TIMEOUT_MS = 8000;

/** 响应体上限（字节） */
const MAX_BYTES = 512 * 1024;

/** 跳转次数上限 */
const MAX_REDIRECTS = 5;

/**
 * 校验目标地址是否允许抓取。
 *
 * ⚠️ 已知局限：DNS 校验与实际连接是**两次独立解析**，理论上存在
 * DNS Rebinding 的时间窗（攻击者让第一次解析返回公网 IP、第二次返回 127.0.0.1）。
 * 彻底关闭需要把连接固定到已校验的 IP 上（自定义 undici dispatcher），
 * 那会牺牲 HTTPS 的 SNI 与证书校验，代价大于收益 —— 本项目是单用户本地应用，
 * 触发前提是用户主动粘贴一个受攻击者控制的域名。此处按「已知残余风险」记录。
 *
 * @param rawUrl 待校验地址
 * @returns 解析并规范化后的地址
 * @throws AppError(VALIDATION_FAILED) 地址格式非法
 * @throws AppError(URL_NOT_ALLOWED) 协议不受支持，或解析到私网地址
 */
async function assertFetchable(rawUrl: string): Promise<{ url: string; domain: string }> {
  const parsed = normalizeUrl(rawUrl);
  if (!parsed.ok) {
    // 协议问题归到「地址不被允许」：与内网地址一样，都属于「这个目标不能抓」
    if (parsed.reason === 'protocol') {
      throw new AppError(ERROR_CODES.URL_NOT_ALLOWED, '只支持 http 与 https 地址');
    }
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, '地址格式不正确');
  }

  // URL 的 hostname 对 IPv6 会带方括号（`[::1]`），先剥掉才是 IP 字面量
  const hostname = new URL(parsed.value.url).hostname.replace(/^\[|\]$/g, '');

  /*
   * IP 字面量直接判定，**不走 DNS**。
   *
   * 走 DNS 的后果：`http://[::1]/` 会先因为「带方括号的名字解析不了」
   * 抛成 3002（抓取失败），而它真正的性质是「地址不被允许」（3003）——
   * 用户看到「抓取失败」会以为是对面站点的问题，跑去重试。
   */
  if (isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) {
      throw new AppError(ERROR_CODES.URL_NOT_ALLOWED, '不允许抓取内网或本机地址');
    }
    return { url: parsed.value.url, domain: parsed.value.domain };
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    // 解析不了域名就没法抓取；用 3002（抓取失败）而不是校验错误，
    // 因为它可能是目标站点临时不可用，而不是用户填错了
    throw new AppError(ERROR_CODES.FETCH_META_FAILED, '无法解析该域名');
  }

  // 只要**任一**解析结果落在禁止范围就拒绝：不能因为「另一个是公网」就放行
  if (addresses.length === 0 || addresses.some((item) => isBlockedAddress(item.address))) {
    throw new AppError(ERROR_CODES.URL_NOT_ALLOWED, '不允许抓取内网或本机地址');
  }

  return { url: parsed.value.url, domain: parsed.value.domain };
}

/**
 * 按字节读取响应体，超过上限或读到 `</head>` 就停。
 *
 * 用流式读取而不是 `response.text()`：后者会把整个响应体（可能是几十 MB）
 * 先读进内存再截断，而 SSRF 之外的第二类风险就是「被一个超大响应拖垮」。
 *
 * @param response fetch 响应
 * @returns 已读取的文本片段
 */
async function readCapped(response: Response): Promise<string> {
  const body = response.body;
  if (!body) return '';

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = '';
  let bytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });

      // 元数据只在 head 里，拿到 </head> 就没必要继续了
      if (text.toLowerCase().includes('</head>') || bytes >= MAX_BYTES) break;
    }
  } finally {
    // 提前中断时必须主动取消，否则连接会一直挂着
    await reader.cancel().catch(() => undefined);
  }

  return text;
}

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
  let target = await assertFetchable(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(target.url, {
        signal: controller.signal,
        // ⚠️ 必须手动处理跳转：交给 fetch 自动跟随的话，
        // 一个公网地址可以 302 到 127.0.0.1，前面的校验就白做了
        redirect: 'manual',
        headers: {
          // 有些站点对无 UA 的请求直接返回 403
          'User-Agent': 'Mozilla/5.0 (compatible; WorkbenchBot/0.1)',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
    } catch (error) {
      // 超时与连接失败归为同一个错误码，但文案必须区分：
      // 「目标站点不存在」和「它太慢」对用户的下一步动作是完全不同的提示
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new AppError(
        ERROR_CODES.FETCH_META_FAILED,
        aborted ? '抓取超时（8 秒）' : '无法访问该地址',
      );
    } finally {
      clearTimeout(timer);
    }

    // 跳转：取出 Location，重新走一遍完整校验（含 DNS 与私网判定）
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new AppError(ERROR_CODES.FETCH_META_FAILED, '跳转缺少目标地址');

      const next = new URL(location, target.url).toString();
      target = await assertFetchable(next);
      continue;
    }

    if (!response.ok) {
      throw new AppError(ERROR_CODES.FETCH_META_FAILED, `目标站点返回 ${response.status}`);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType && !/text\/html|application\/xhtml|text\/plain/i.test(contentType)) {
      throw new AppError(ERROR_CODES.FETCH_META_FAILED, '该地址不是网页');
    }

    const html = await readCapped(response);
    const meta = parseHtmlMeta(sliceHead(html), target.url);

    return {
      url: target.url,
      domain: target.domain,
      // 标题为空时用域名兜底：空标题的收藏卡片在列表里完全无法辨认
      title: meta.title || target.domain,
      description: meta.description,
      faviconUrl: meta.faviconUrl,
    };
  }

  throw new AppError(ERROR_CODES.FETCH_META_FAILED, '跳转次数过多');
}
