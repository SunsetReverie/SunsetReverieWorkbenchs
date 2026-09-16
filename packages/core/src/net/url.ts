/**
 * URL 规范化与去重键。
 *
 * 为什么需要它：同一篇文章的链接会有十几种写法 ——
 * 带不带 `www.`、末尾有没有 `/`、有没有 `?utm_source=...`。
 * 若直接拿原始 URL 判重，「同一篇文章收藏两次」几乎是必然会发生的事。
 *
 * 放在 core（纯函数）而不是服务层：这段逻辑是**可测的业务规则**，
 * 而且将来导入浏览器书签时前端也可能要用同一份口径。
 */

/**
 * 去重时需要忽略的跟踪参数。
 *
 * 刻意**不**包含 `ref` / `from` 这类常见但语义模糊的参数：
 * 它们有时是页面逻辑的一部分（如 `?from=share` 决定展示样式），
 * 去掉会改变链接指向的内容。跟踪参数则永远是噪声。
 */
const TRACKING_PARAMS = [
  'fbclid',
  'gclid',
  'msclkid',
  'spm',
  'share_token',
  'hmsr',
  'hmpl',
  'hmcu',
  'hmkw',
  'hmci',
];

/** 需要剥离的查询参数前缀 */
const TRACKING_PREFIXES = ['utm_'];

/** 规范化的结果 */
export interface NormalizedUrl {
  /** 规范化后的 URL（存储与展示都用它） */
  url: string;
  /** 去重键（唯一的用途是判重，不要拿它当链接打开） */
  urlKey: string;
  /** 展示用域名（去掉 `www.`，失败时为原始 host） */
  domain: string;
}

/** 解析结果 */
export type UrlParseResult =
  { ok: true; value: NormalizedUrl } | { ok: false; reason: 'invalid' | 'protocol' };

/**
 * 判断查询参数是否需要丢弃。
 *
 * @param name 参数名（调用前已被转成小写）
 * @returns 是否为跟踪参数
 */
function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix)) || TRACKING_PARAMS.includes(lower)
  );
}

/**
 * 解析并规范化一个 URL。
 *
 * 只接受 `http` / `https`：其它协议（`file:`、`javascript:`、`data:`）
 * 既不能抓取也不该被当成收藏项存下来。
 *
 * @param raw 用户输入的原始地址（允许缺协议，会自动补 `https://`）
 * @returns 规范化结果；失败时给出原因
 *
 * @example
 * normalizeUrl('www.example.com/a/?utm_source=x#top')
 * // => { ok: true, value: { url: 'https://www.example.com/a', urlKey: 'example.com/a', domain: 'example.com' } }
 */
export function normalizeUrl(raw: string): UrlParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'invalid' };

  const hasProtocol = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);

  // 用户通常直接粘贴 `example.com/path`，补一个默认协议再解析
  const withProtocol = hasProtocol ? trimmed : `https://${trimmed}`;

  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'protocol' };
  }

  if (!parsed.hostname) return { ok: false, reason: 'invalid' };

  /*
   * 用户**没写协议**、且主机名里没有点时，判定为「这根本不是网址」。
   *
   * 必须拦这一条：`new URL()` 会把任意非 ASCII 字符串当成 IDN 域名接受，
   * 于是用户输入「根本不是地址」会被解析成一个合法的 punycode 单标签主机名，
   * 一路通过校验、最后存成一条永远打不开的收藏。
   *
   * 判据放在「没写协议」这个前提下，是为了不误伤 `http://router/`
   * 这类用户明确写出的内网/单标签地址 —— 那是真实存在的用法。
   */
  if (!hasProtocol && !parsed.hostname.includes('.')) {
    return { ok: false, reason: 'invalid' };
  }

  // 追踪参数先收集再统一删除：边遍历边删会跳过相邻项
  const keep: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams) {
    if (!isTrackingParam(key)) keep.push([key, value]);
  }
  // 参数顺序不同也会产生不同的字符串，因此排序后再拼
  keep.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const search = keep.length > 0 ? `?${keep.map(([k, v]) => `${k}=${v}`).join('&')}` : '';

  // 末尾斜杠去掉：`/a/` 与 `/a` 在绝大多数站点是同一页
  const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, '');

  // hash 一律丢弃：锚点指向同一篇文章的不同位置，不该算两个收藏
  const url = `${parsed.protocol}//${parsed.host}${pathname}${search}`;

  const urlKey = `${parsed.host.replace(/^www\./i, '').toLowerCase()}${pathname}${search}`;
  const domain = parsed.hostname.replace(/^www\./i, '');

  return { ok: true, value: { url, urlKey, domain } };
}
