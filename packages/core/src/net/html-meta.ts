/**
 * 从 HTML 片段中提取元数据（标题 / 描述 / 图标）。
 *
 * 刻意**不引 HTML 解析器**：这段逻辑只需要从 `<head>` 里取三样东西，
 * 而且：
 * - 服务端为了 SSRF 防护只会读到 `</head>` 就停（见 fetch-meta 服务），
 *   拿到的本来就不是完整文档，DOM 解析器反而要处理更多残缺情况；
 * - 正则没有 DOM 构建开销，抓取 512KB 上限的文档时差距明显。
 *
 * 所有函数都是纯函数：给同样的 HTML 出同样的结果，因此可直接单测。
 */

/** 常见 HTML 实体（只覆盖元数据里真正会出现的那些） */
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  '#39': "'",
  '#x27': "'",
};

/**
 * 解码 HTML 实体与数字实体。
 *
 * @param input 原始文本
 * @returns 解码后的文本
 */
export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
    const key = code.toLowerCase();
    const known = ENTITIES[key];
    if (known !== undefined) return known;

    if (key.startsWith('#x')) {
      const value = Number.parseInt(key.slice(2), 16);
      return Number.isNaN(value) ? match : String.fromCodePoint(value);
    }
    if (key.startsWith('#')) {
      const value = Number.parseInt(key.slice(1), 10);
      return Number.isNaN(value) ? match : String.fromCodePoint(value);
    }
    // 不认识的实体原样保留，不做猜测
    return match;
  });
}

/** 抓取到的网页元数据 */
export interface PageMeta {
  /** 标题（优先 og:title，回退 <title>） */
  title: string;
  /** 描述（优先 og:description / meta description） */
  description: string;
  /** 图标地址（已解析为绝对路径） */
  faviconUrl: string | null;
}

/**
 * 取某个 `<meta>` 标签的 content 值。
 *
 * @param html HTML 文本
 * @param keys 候选的 name / property 值（按优先级）
 * @returns content 值；未命中返回空串
 */
function findMeta(html: string, keys: string[]): string {
  for (const key of keys) {
    // 属性顺序不固定（content 可能在 name 前），因此分两种顺序各匹配一次
    const patterns = [
      new RegExp(
        `<meta[^>]+(?:name|property)\\s*=\\s*["']${key}["'][^>]*content\\s*=\\s*["']([^"']*)["']`,
        'i',
      ),
      new RegExp(
        `<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*(?:name|property)\\s*=\\s*["']${key}["']`,
        'i',
      ),
    ];

    for (const pattern of patterns) {
      const matched = html.match(pattern);
      if (matched?.[1]) return decodeEntities(matched[1]).trim();
    }
  }
  return '';
}

/**
 * 把可能相对的地址解析为绝对地址。
 *
 * @param href 原始地址
 * @param baseUrl 页面地址（作为基准）
 * @returns 绝对地址；无法解析时返回 null
 */
function toAbsolute(href: string, baseUrl: string): string | null {
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return null;
  }
}

/**
 * 解析网页元数据。
 *
 * 优先级：`og:*` > 普通 meta > `<title>`。
 * 之所以偏向 Open Graph：它是站点**主动**为分享场景准备的摘要，
 * 通常比 `<title>`（常带站点名后缀、栏目名）更干净。
 *
 * @param html HTML 文本（不要求完整文档）
 * @param baseUrl 页面最终地址，用于把相对路径的图标解析成绝对地址
 * @returns 元数据；缺失字段以空串 / null 表示，由调用方决定是否让用户手填
 */
export function parseHtmlMeta(html: string, baseUrl: string): PageMeta {
  const ogTitle = findMeta(html, ['og:title']);
  const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const title = (ogTitle || decodeEntities(titleTag)).trim();

  const description = findMeta(html, ['og:description', 'description']);

  // 逐个候选尝试，第一个能解析成绝对地址的胜出
  const iconPatterns = [
    /<link[^>]+rel\s*=\s*["'][^"']*icon[^"']*["'][^>]*href\s*=\s*["']([^"']+)["']/i,
    /<link[^>]+href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["'][^"']*icon[^"']*["']/i,
  ];

  let faviconUrl: string | null = null;
  for (const pattern of iconPatterns) {
    const href = html.match(pattern)?.[1];
    if (href) {
      faviconUrl = toAbsolute(href, baseUrl);
      if (faviconUrl) break;
    }
  }

  return { title, description, faviconUrl };
}

/**
 * 截取到 `</head>` 为止的片段。
 *
 * 抓取网页时只解析头部即可拿到全部元数据，
 * 提前截断能避免把整个正文读进内存 —— 这是响应体上限之外的第二道闸。
 *
 * @param html HTML 文本
 * @returns 头部片段；没有 `</head>` 时原样返回（可能本就不是完整文档）
 */
export function sliceHead(html: string): string {
  const end = html.toLowerCase().indexOf('</head>');
  return end < 0 ? html : html.slice(0, end);
}
