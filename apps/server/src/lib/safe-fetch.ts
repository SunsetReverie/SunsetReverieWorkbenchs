import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlockedAddress, normalizeUrl } from '@workbench/core';
import { ERROR_CODES } from '@workbench/shared';
import { AppError } from './errors';

/**
 * 「带 SSRF 防护的对外抓取」——**全项目唯一一份实现**。
 *
 * ## 为什么必须只有一份
 *
 * 服务端主动向外发请求的地方，目前有两处：
 * 1. 收藏模块抓网页元数据（`metadata.service`）；
 * 2. AI 读取用户/模型给出的网址（`web.service`）。
 *
 * 防护有五个环节（协议、IP 字面量、DNS、逐跳跳转、体积与超时）。
 * 两个调用点各写一份的话，**必然**出现「有一处漏了某一环」——
 * 而漏掉的那一环不会报错，只会让某个入口变成敞开的门。
 * 把五环封在一个函数里，新增入口只能复用它。
 *
 * ## 防护环节（对应 docs/工程规范与交付.md §5 第 7 条）
 *
 * 1. 仅允许 http/https；
 * 2. IP 字面量**直接判定**，不走 DNS（见 `assertFetchable` 的说明）；
 * 3. DNS 解析后拒绝私网 / 回环 / 保留地址；
 * 4. **手动逐跳处理跳转**并逐跳重新校验（跟随跳转是最常见的绕过手法）；
 * 5. 超时、响应体上限、按需提前停止（只读 `</head>` 之类）。
 *
 * ## 已知残余风险
 *
 * DNS 校验与实际连接是**两次独立解析**，理论上存在 DNS Rebinding 的时间窗
 * （攻击者让第一次解析返回公网 IP、第二次返回 127.0.0.1）。彻底关闭需要把
 * 连接固定到已校验的 IP（自定义 undici dispatcher），那会牺牲 HTTPS 的
 * SNI 与证书校验，代价大于收益。此处按「已知残余风险」记录，不是遗漏。
 */

/** 默认超时（毫秒） */
const DEFAULT_TIMEOUT_MS = 8000;

/** 跳转次数上限 */
const MAX_REDIRECTS = 5;

/** 抓取结果 */
export interface SafeFetchResult {
  /** 最终地址（跟随跳转之后） */
  url: string;
  /** 展示用域名 */
  domain: string;
  /** 响应头里的 content-type */
  contentType: string;
  /** 已读取的响应体文本（可能因上限被截断） */
  text: string;
  /** 实际读取的字节数 */
  bytes: number;
}

/** 抓取选项 */
export interface SafeFetchOptions {
  /**
   * 响应体字节上限。
   *
   * 用流式读取而不是 `response.text()`：后者会把整个响应体
   * （可能是几十 MB）先读进内存再截断 —— 那本身就是一类攻击面。
   */
  maxBytes: number;
  /** 允许的 content-type（正则）。不符合的地址直接拒绝，不做猜测 */
  accept: RegExp;
  /** 读到满足条件的内容就停（例如元数据只需要 `</head>` 之前的部分） */
  stopAfter?: (text: string) => boolean;
  /** 超时（毫秒），默认 8 秒 */
  timeoutMs?: number;
}

/**
 * 校验目标地址是否允许抓取。
 *
 * @param rawUrl 待校验地址
 * @returns 解析并规范化后的地址与域名
 * @throws AppError(VALIDATION_FAILED) 地址格式非法
 * @throws AppError(URL_NOT_ALLOWED) 协议不受支持，或解析到私网地址
 * @throws AppError(FETCH_META_FAILED) 域名解析失败
 */
export async function assertFetchable(rawUrl: string): Promise<{ url: string; domain: string }> {
  const parsed = normalizeUrl(rawUrl);
  if (!parsed.ok) {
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
   * 抛成「抓取失败」，而它真正的性质是「地址不被允许」——
   * 用户看到「抓取失败」会以为是对面站点的问题，跑去重试。
   */
  if (isIP(hostname) !== 0) {
    if (isBlockedAddress(hostname)) {
      throw new AppError(ERROR_CODES.URL_NOT_ALLOWED, '不允许访问内网或本机地址');
    }
    return { url: parsed.value.url, domain: parsed.value.domain };
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true });
  } catch {
    // 解析不了域名就没法抓取；用「抓取失败」而不是校验错误，
    // 因为它可能是目标站点临时不可用，而不是用户填错了
    throw new AppError(ERROR_CODES.FETCH_META_FAILED, '无法解析该域名');
  }

  // 只要**任一**解析结果落在禁止范围就拒绝：不能因为「另一个是公网」就放行
  if (addresses.length === 0 || addresses.some((item) => isBlockedAddress(item.address))) {
    throw new AppError(ERROR_CODES.URL_NOT_ALLOWED, '不允许访问内网或本机地址');
  }

  return { url: parsed.value.url, domain: parsed.value.domain };
}

/**
 * 按字节读取响应体，到上限或满足停止条件就停。
 *
 * @param response fetch 响应
 * @param options 抓取选项
 * @returns 已读取的文本与实际字节数
 */
async function readCapped(
  response: Response,
  options: SafeFetchOptions,
): Promise<{ text: string; bytes: number }> {
  const body = response.body;
  if (!body) return { text: '', bytes: 0 };

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = '';
  let bytes = 0;
  let stopped = false;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      bytes += value.byteLength;
      text += decoder.decode(value, { stream: true });

      if (bytes >= options.maxBytes || options.stopAfter?.(text)) {
        stopped = true;
        break;
      }
    }
  } finally {
    // 提前中断时必须主动取消，否则连接会一直挂着
    await reader.cancel().catch(() => undefined);
  }

  void stopped;
  return { text, bytes };
}

/**
 * 带 SSRF 防护地抓取一个地址。
 *
 * @param rawUrl 目标地址
 * @param options 抓取选项
 * @returns 抓取结果
 * @throws AppError 地址不被允许 / 抓取失败
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions,
): Promise<SafeFetchResult> {
  let target = await assertFetchable(rawUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetch(target.url, {
        signal: controller.signal,
        /*
         * ⚠️ 必须手动处理跳转：交给 fetch 自动跟随的话，
         * 一个公网地址可以 302 到 127.0.0.1，前面的校验就白做了。
         */
        redirect: 'manual',
        headers: {
          // 有些站点对无 UA 的请求直接返回 403
          'User-Agent': 'Mozilla/5.0 (compatible; SunsetReverieWorkbenchsBot/0.1)',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
        },
      });
    } catch (error) {
      // 超时与连接失败归为同一个错误码，但文案必须区分：
      // 「目标站点不存在」和「它太慢」对用户的下一步动作完全不同
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new AppError(
        ERROR_CODES.FETCH_META_FAILED,
        aborted ? `访问超时（${Math.round(timeoutMs / 1000)} 秒）` : '无法访问该地址',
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
    if (contentType && !options.accept.test(contentType)) {
      throw new AppError(ERROR_CODES.FETCH_META_FAILED, '该地址不是网页或纯文本');
    }

    const { text, bytes } = await readCapped(response, options);

    return { url: target.url, domain: target.domain, contentType, text, bytes };
  }

  throw new AppError(ERROR_CODES.FETCH_META_FAILED, '跳转次数过多');
}
