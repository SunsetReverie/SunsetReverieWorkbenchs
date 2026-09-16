/**
 * 把网页 HTML 变成「可读正文」，并剥掉肉眼看不见的字符。
 *
 * ## 这个文件在防什么
 *
 * 联网检索/网页读取会让**完全由第三方控制的内容**进入模型上下文 ——
 * 这是威胁模型里风险最高的一条路径（docs/AI模块威胁模型.md §2）。
 *
 * 它先说清楚自己**不是**什么：
 *
 * > ⚠️ **这不是安全边界。** 清洗必然不完备，想绕过的人总能造出绕过的页面。
 * > 真正的边界是另外两件事：
 * > 1. 内容被明确标注为「数据」，不是指令；
 * > 2. **写操作必须由用户确认**，因此注入的收益上限被锁死。
 *
 * 那它有什么用？**让「藏在页面里、用户看不见的内容」难以藏身。**
 * 攻击者最想要的状态是：模型读到一句指令，而用户在屏幕上完全看不到它 ——
 * 那样用户就没有任何机会察觉。这里把常见的藏法拆掉：
 *
 * | 藏法 | 为什么危险 |
 * | --- | --- |
 * | `display:none` / `hidden` / `aria-hidden` 的元素 | 用户看不到，而朴素地去标签会**保留**文字 |
 * | HTML 注释 | 同上 |
 * | 零宽字符（`U+200B`~`U+200D`、`U+FEFF`） | 能把指令拼在正常文字中间而不被看出 |
 * | 双向控制符（`U+202A`~`U+202E` 等） | **能把屏幕上的显示顺序反过来**，用户看到的与模型读到的是两段不同的文字 |
 * | 数值实体（`&#x5ffd;`…） | 明文写着「忽略指令」会被一眼看到，写成实体就未必 |
 *
 * 最后两条尤其值得单独记住：它们不需要任何 HTML 技巧，
 * 一段纯文本就能让「所见」与「所读」不一致。
 */

/** 零宽字符：占位但不可见，常用于把指令藏在正常文字里 */
const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

/**
 * 双向控制符与方向性标记。
 *
 * 它们会改变渲染方向，从而**让屏幕上的显示顺序与字符顺序脱离**——
 * 用户读到的是 A，模型拿到的是 B。
 */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/g;

/**
 * 其它不应出现在正文里的控制字符。
 *
 * 保留 `\n` 与 `\t`（前者是段落，后者是排版）。C0 区其余字符与
 * `U+0080`~`U+009F` 一律去掉：它们不显示，却能被模型读到。
 */
/* eslint-disable-next-line no-control-regex -- 本规则是来「匹配控制字符」的，
   而这正是它的用途：把这些字符从正文里剥掉。它们不显示，却能被模型读到 */
const OTHER_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

/**
 * 剥掉不可见字符。
 *
 * @param text 原始文本
 * @returns 去掉零宽字符、双向控制符与其它控制字符的文本
 */
export function stripInvisibleChars(text: string): string {
  return text.replace(ZERO_WIDTH, '').replace(BIDI_CONTROLS, '').replace(OTHER_CONTROLS, '');
}

/**
 * 判断一个开标签的属性是否把它所在的元素藏了起来。
 *
 * @param attributes 开标签里 `标签名` 之后、`>` 之前的部分
 * @returns 是否属于隐藏元素
 */
export function isHiddenTag(attributes: string): boolean {
  // 布尔属性：`<div hidden>`
  if (/(^|\s)hidden(\s|=|$|\/)/i.test(attributes)) return true;
  // ARIA 明确声明对辅助技术不可见
  if (/aria-hidden\s*=\s*["']?true/i.test(attributes)) return true;

  const style = /style\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
  const raw = style?.[1] ?? style?.[2];
  if (!raw) return false;

  const compact = raw.replace(/\s+/g, '');
  return (
    /display:\s*none/i.test(compact) ||
    /visibility:\s*hidden/i.test(compact) ||
    // 字号 0 / 完全透明：文字还在，但看不见
    /font-size:\s*0/i.test(compact) ||
    /opacity:\s*0(\.0*)?(;|$)/i.test(compact) ||
    /color:\s*(transparent|rgba\([^)]*,\s*0(\.0*)?\s*\))/i.test(compact) ||
    // 用绝对定位把内容移出可视区域（比 display:none 更隐蔽）
    /(left|top|text-indent):\s*-\d{3,}/i.test(compact)
  );
}

/**
 * 开标签匹配。
 *
 * 属性部分写成 `(?:"[^"]*"|'[^']*'|[^>"'])*`：**必须**跳过引号里的 `>`，
 * 否则 `<div title="a>b" style="display:none">` 会被在 `a>` 处切断，
 * 隐藏样式就看不见了 —— 一个「过滤器看起来在跑、实际上漏掉」的典型形态。
 */
const OPEN_TAG = /<([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;

/** 闭标签 */
const CLOSE_TAG = /<\/([a-z][a-z0-9-]*)\s*>/gi;

/**
 * 找某个开标签对应的闭标签位置（考虑同名嵌套）。
 *
 * @param html 全文
 * @param tag 标签名（小写）
 * @param from 从哪个下标开始找
 * @returns 闭标签结束后的下标；找不到返回 -1
 */
function findClosingTag(html: string, tag: string, from: number): number {
  CLOSE_TAG.lastIndex = from;
  OPEN_TAG.lastIndex = from;

  let depth = 1;

  for (;;) {
    const close = CLOSE_TAG.exec(html);
    const open = OPEN_TAG.exec(html);

    // 谁先出现谁先处理
    if (!close && !open) return -1;

    if (open && (!close || open.index < close.index)) {
      if (open[1]?.toLowerCase() === tag) depth += 1;
      continue;
    }

    if (close) {
      if (close[1]?.toLowerCase() === tag) {
        depth -= 1;
        if (depth === 0) return close.index + close[0].length;
      }
    }
  }
}

/**
 * 把隐藏元素连同它的内容一起删掉。
 *
 * ## 为什么是显式扫描而不是一条正则
 *
 * 直觉写法是 `<tag attrs>[\s\S]*?</tag>` 加一个判断回调。它有个致命问题：
 * 正则先匹配到**外层**标签，外层不隐藏就直接放行整段 ——
 * 内层的隐藏元素根本没被检查：
 *
 * ```
 * <div class="x">正文<span style="display:none">注入指令</span></div>
 * └─ 正则在这里就配对完了，内层的隐藏 span 完全没被看到 ─┘
 * ```
 *
 * 而「把隐藏内容包在一层普通标签里」是几乎零成本的绕过。
 * 因此这里从左到右扫描，遇到隐藏的开标签才跳到它的配对闭标签。
 *
 * 仍然是尽力而为：HTML 里 `<p>` 之类可以省略闭标签，
 * 那时候配对会失败 —— 失败时**只丢掉开标签本身**，
 * 而不是把后面所有正文一起吞掉（少一段正文比吞掉整页好）。
 *
 * @param html 原始 HTML
 * @returns 去掉隐藏元素后的 HTML
 */
export function dropHiddenElements(html: string): string {
  let out = '';
  let cursor = 0;

  OPEN_TAG.lastIndex = 0;

  for (;;) {
    const match = OPEN_TAG.exec(html);
    if (!match) break;

    const tag = match[1]?.toLowerCase() ?? '';
    const attributes = match[2] ?? '';
    if (!isHiddenTag(attributes)) continue;

    // 保留隐藏元素之前的原文
    out += html.slice(cursor, match.index);

    const end = findClosingTag(html, tag, OPEN_TAG.lastIndex);
    if (end < 0) {
      cursor = match.index + match[0].length;
      OPEN_TAG.lastIndex = cursor;
    } else {
      cursor = end;
      OPEN_TAG.lastIndex = end;
    }

    out += ' ';
  }

  return out + html.slice(cursor);
}

/** 连内容一起删掉的元素 */
const DROPPED_ELEMENTS =
  /<(script|style|noscript|template|iframe|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/** 孤立的开/闭标签（没有配对的那半截） */
const LONE_DROPPED = /<\/?(script|style|noscript|template|iframe|svg|head)\b[^>]*>/gi;

/** HTML 注释：用户看不到，朴素去标签却会保留 */
const COMMENTS = /<!--[\s\S]*?-->/g;

/** 常见的 HTML 实体（只处理会出现的那几个，不引入完整实体表） */
const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&mdash;': '—',
  '&ndash;': '–',
  '&hellip;': '…',
};

/**
 * 把 HTML 提取为可读文本。
 *
 * @param html 原始 HTML
 * @param maxChars 结果字符数上限（超出截断并注明）
 * @returns 适合交给模型的正文
 */
export function extractReadableText(html: string, maxChars = 20_000): string {
  // 1) 内容本身不该存在的部分：注释、脚本、样式、模板、隐藏元素
  let text = html.replace(COMMENTS, ' ').replace(DROPPED_ELEMENTS, ' ');
  text = text.replace(LONE_DROPPED, ' ');
  text = dropHiddenElements(text);
  // 隐藏元素的删除会改变嵌套关系，注释可能因此暴露出来，再清一次
  text = text.replace(COMMENTS, ' ');

  // 2) 去标签
  text = text.replace(/<[^>]*>/g, ' ');

  // 3) 实体：先具名，再数值（数值实体常被用来藏字）
  for (const [entity, char] of Object.entries(ENTITIES)) {
    text = text.split(entity).join(char);
  }
  text = text.replace(/&#(x?)([0-9a-f]+);/gi, (_match, hex: string, code: string) => {
    const value = Number.parseInt(code, hex ? 16 : 10);
    // 越界的编码点不还原，避免造出非法字符串
    return Number.isFinite(value) && value > 0 && value <= 0x10ffff
      ? String.fromCodePoint(value)
      : ' ';
  });

  // 4) 不可见字符（实体解码之后再来一次，`&#8203;` 这类要在这里才现形）
  text = stripInvisibleChars(text);

  // 5) 空白归一：行内连续空白压成一个，连续空行压成一个
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/[^\S\n]+/g, ' ').trim();
    if (line === '' && lines[lines.length - 1] === '') continue;
    lines.push(line);
  }

  const result = lines.join('\n').trim();

  return result.length > maxChars ? `${result.slice(0, maxChars)}\n…（内容过长，已截断）` : result;
}
