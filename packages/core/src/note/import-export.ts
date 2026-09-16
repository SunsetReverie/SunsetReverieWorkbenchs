import { sanitizeFileName } from '../file/file-kind';

/**
 * 笔记的 `.md` 导入 / 导出。
 *
 * ## 这一对接口的分工
 *
 * `.md` 是**可移植**的那条路径：导出的文件要能直接丢进 Obsidian / Typora
 * 继续读。因此它只带走**文档内容**（正文 + 标题 + 时间），
 * 而标签、置顶、所属文件夹这些**库内组织信息**不带走 ——
 * 那些属于结构化导出（`/system/export`）的职责。
 * 两条路各管一件事，比让 `.md` 什么都塞要好。
 *
 * ## 往返（roundtrip）是设计目标
 *
 * 「导出 → 再导入」应当得到同一篇笔记。因此：
 * - 导出时把标题写进 **YAML frontmatter**
 * - 导入时优先读 frontmatter 的标题，并把它从正文里**剥掉**
 *
 * 不这么做的话，往返一次正文里就会多出一段 frontmatter，
 * 再往返一次多两段 —— 这类「用了半年才发现正文越来越脏」的问题。
 */

/** frontmatter 解析结果 */
export interface ParsedMarkdown {
  /** frontmatter 里的 `title`（没有则为 null） */
  title: string | null;
  /** 去掉 frontmatter 之后的正文 */
  body: string;
}

/** 编码检测结果 */
export interface DecodedMarkdown {
  text: string;
  /** 是否带 UTF-8 BOM（导出给 Windows 的编辑器时经常遇到） */
  hadBom: boolean;
  /** 是否是合法的 UTF-8 */
  valid: boolean;
}

/**
 * 解码 Markdown 字节。
 *
 * ## 为什么用 `fatal: true` 而不是查 U+FFFD
 *
 * 直觉做法是宽松解码、然后检查结果里有没有替换字符 `\uFFFD`。
 * 但那会**误伤**：一篇正文里本来就含 `\uFFFD` 的笔记（有人粘贴过）
 * 会被判成「编码不对」而拒绝导入。
 *
 * 严格解码不会有这个问题：非法字节序列会让它抛错，而合法 UTF-8 编码的
 * `\uFFFD` 能正常解出来。判断是确定的，不依赖启发式。
 *
 * @param bytes 文件字节
 * @returns 解码结果；`valid` 为 false 时 `text` 是尽力而为的结果
 */
export function decodeMarkdown(bytes: Uint8Array): DecodedMarkdown {
  let hadBom = false;
  let view = bytes;

  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    hadBom = true;
    view = bytes.subarray(3);
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(view);
    return { text, hadBom, valid: true };
  } catch {
    // 宽松解一次只为了让调用方能打出一段可读的日志；这个结果**不会**被存下来
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(view),
      hadBom,
      valid: false,
    };
  }
}

/**
 * 给 frontmatter 的值加引号。
 *
 * ⚠️ 不能直接 `title: ${value}`。标题里一个冒号就能让整段 YAML 失效
 * （`title: 会议: 排期`），而换行更糟 —— 它会把后面的字段挤成正文。
 * 一律加双引号并转义，是最省心的做法。
 *
 * @param value 原始值
 * @returns 可安全写进 frontmatter 的值
 */
export function quoteFrontmatterValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ')}"`;
}

/**
 * 去掉引号并反转义。
 *
 * @param raw 可能被引号包裹的值
 * @returns 还原后的值
 */
function unquoteFrontmatterValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"') || trimmed.length < 2) return trimmed;

  return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

/**
 * 拆分 frontmatter 与正文。
 *
 * ⚠️ 只有**开头就是 `---`** 且能找到**配对的结束 `---`** 时才当成 frontmatter。
 *
 * 少了后半句会出一个隐蔽的事故：一篇以 `---`（Markdown 的水平分割线）
 * 开头的笔记，若在文末没有另一个 `---`，整篇正文会被当成 frontmatter 吃掉，
 * 导入后变成一篇空笔记 —— 而文件本身是好的。
 *
 * 解析器刻意只认 `key: value` 这种最简单的形式：这东西由我们自己写出，
 * 引入一个完整的 YAML 解析器是为一个不存在的需求增加依赖与攻击面。
 *
 * @param content 文件内容
 * @returns frontmatter 里的标题与正文
 */
export function splitFrontmatter(content: string): ParsedMarkdown {
  const normalized = content.replace(/^\uFEFF/, '');

  // 必须是第一行就是 `---`（允许行尾空白）
  const firstLineEnd = normalized.indexOf('\n');
  if (firstLineEnd === -1 || normalized.slice(0, firstLineEnd).trim() !== '---') {
    return { title: null, body: normalized };
  }

  const rest = normalized.slice(firstLineEnd + 1);

  // 找配对的结束分隔符
  const lines = rest.split('\n');
  const endIndex = lines.findIndex((line) => line.trim() === '---');

  // 没有结束分隔符 → 这不是 frontmatter，原样返回
  if (endIndex === -1) return { title: null, body: normalized };

  const frontmatter = lines.slice(0, endIndex);

  /*
   * ⚠️ frontmatter 与正文之间的空行必须在这里**吃掉**。
   *
   * 那个空行是分隔符，不是正文的一部分（`buildNoteDocument` 也会写一个）。
   * 不剥掉的话「导出 → 导入 → 再导出」每往返一次就多一行空白 ——
   * 我写的第一版就是这样，往返两次的产物与一次的不相等（被往返测试抓到）。
   *
   * 只剥**空白行**，不碰空格与制表符：`    code` 在 Markdown 里是
   * 缩进代码块，把前导空格一起吃掉会改变正文语义。
   */
  const body = lines
    .slice(endIndex + 1)
    .join('\n')
    .replace(/^[\r\n]+/, '');

  let title: string | null = null;
  for (const line of frontmatter) {
    const match = /^title\s*:\s*(.*)$/.exec(line);
    if (match?.[1] !== undefined) {
      const value = unquoteFrontmatterValue(match[1]);
      if (value) title = value;
      break;
    }
  }

  return { title, body };
}

/**
 * 取正文里第一个 Markdown 标题。
 *
 * ⚠️ **必须跳过代码块里的 `#`**。
 *
 * ` ```sh\n# 安装依赖\n``` ` 里的那一行是注释，不是标题。
 * 不跳过的话，一篇以代码块开头的笔记（比如一份操作记录）
 * 会被命名为「安装依赖」—— 而那是正文里的一句注释。
 *
 * @param body 正文
 * @returns 标题文本；没有则为 null
 */
export function firstMarkdownHeading(body: string): string | null {
  /** 是否处于围栏代码块内 */
  let inFence = false;
  /** 当前围栏的标记（``` 或 ~~~）与长度，用于配对 */
  let fenceChar = '';
  let fenceLength = 0;

  for (const line of body.split('\n')) {
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);

    if (fence?.[1]) {
      const marker = fence[1];

      if (!inFence) {
        inFence = true;
        fenceChar = marker[0] ?? '`';
        fenceLength = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLength) {
        inFence = false;
      }

      continue;
    }

    if (inFence) continue;

    // ATX 标题：最多 3 个前导空格 + 1~6 个 # + 空格 + 文本 + 可选的行尾 #
    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading?.[1]) {
      const text = heading[1].trim();
      if (text) return text;
    }
  }

  return null;
}

/**
 * 推断一篇导入笔记的标题。
 *
 * 优先级：frontmatter 的 `title` → 正文第一个标题 → 文件名 → 兜底。
 *
 * 把「正文标题」排在「文件名」前面：文件名常常是 `未命名.md`、
 * `笔记 1.md` 这类没有信息量的东西，而正文第一行往往就是真正的标题。
 *
 * @param fileName 原始文件名
 * @param content 文件内容
 * @returns 标题
 */
export function deriveNoteTitle(fileName: string, content: string): string {
  const { title, body } = splitFrontmatter(content);
  if (title) return title.slice(0, 200);

  const heading = firstMarkdownHeading(body);
  if (heading) return heading.slice(0, 200);

  // 文件名去掉扩展名。用 `lastIndexOf` 而不是切固定长度：
  // `我的笔记.v2.md` 应当得到 `我的笔记.v2`
  const base = fileName.replace(/\\/g, '/').split('/').pop() ?? '';
  const stem = base.replace(/\.(md|markdown|txt)$/i, '').trim();

  return (stem || '未命名笔记').slice(0, 200);
}

/**
 * 由标题构造导出文件名。
 *
 * @param title 笔记标题
 * @returns 安全的文件名（含 `.md`）
 */
export function buildNoteFileName(title: string): string {
  const safe = sanitizeFileName(title || '未命名笔记');

  // 标题里已经写了扩展名就不再补一个，否则会导出成 `周报.md.md`
  return /\.(md|markdown)$/i.test(safe) ? safe : `${safe}.md`;
}

/**
 * 构造导出的 Markdown 文档。
 *
 * 正文**原样**输出、不加 `# 标题`：标题已经在 frontmatter 里，
 * 再插一个 H1 会让「导入 → 导出」变成「正文里多一行标题 → 再多一行」。
 *
 * @param input 笔记字段
 * @returns 完整的 `.md` 内容
 */
export function buildNoteDocument(input: {
  title: string;
  createdAt: number;
  updatedAt: number;
  contentMd: string;
}): string {
  const lines = [
    '---',
    `title: ${quoteFrontmatterValue(input.title)}`,
    `created: ${new Date(input.createdAt).toISOString()}`,
    `updated: ${new Date(input.updatedAt).toISOString()}`,
    '---',
    '',
  ];

  return `${lines.join('\n')}\n${input.contentMd}`;
}

/**
 * 判断导入的内容是否值得存下来。
 *
 * 空文件（或只有 frontmatter）不该产生一篇空笔记：
 * 批量导入时那会在列表里塞进一堆没有内容的条目，
 * 而用户要自己去一条条删。
 *
 * @param content 文件内容
 * @returns 是否为空
 */
export function isEmptyDocument(content: string): boolean {
  const { body } = splitFrontmatter(content);

  return body.trim().length === 0;
}
