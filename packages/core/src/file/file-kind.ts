/**
 * 文件类型判定、嗅探与文件名净化。
 *
 * 这里是上传安全的第一道闸，全部是纯函数，因此可以被穷举测试 ——
 * 这类判定最怕的就是「写错一位、静默放过一类文件」，只有测试能兜住。
 *
 * 核心原则：**扩展名只用来做白名单初筛，真实类型一律以文件头为准。**
 * 把 `evil.exe` 改名成 `evil.png` 是最常见的绕过手法，
 * 任何「只看扩展名」的实现都会放过它。
 */

/** 文件大类（对应设计稿的四类） */
export type FileCategory = 'image' | 'document' | 'archive' | 'text';

/**
 * 扩展名白名单：扩展名（小写、不含点）→ 所属大类。
 *
 * 图片**刻意只收 5 种**（jpg/png/gif/webp/svg），与工程规范 §5 第 5 条一致。
 * bmp / avif / ico / tiff 虽然也是图片，但不在规范列表内 ——
 * 少收一种格式就少一份解析风险，需要时再逐个加（一行的事）。
 *
 * 可执行文件（exe/dll/so/dylib/msi/com/bat/cmd/jar/app）**一律不收**。
 * `.sh` / `.py` 属于代码文本：浏览器不会执行它们，作为附件下载是安全的。
 */
const EXTENSION_CATEGORY: Record<string, FileCategory> = {
  // 图片
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  svg: 'image',
  // 文档
  pdf: 'document',
  doc: 'document',
  docx: 'document',
  xls: 'document',
  xlsx: 'document',
  ppt: 'document',
  pptx: 'document',
  odt: 'document',
  ods: 'document',
  odp: 'document',
  rtf: 'document',
  epub: 'document',
  md: 'document',
  txt: 'document',
  csv: 'document',
  // 压缩包
  zip: 'archive',
  rar: 'archive',
  '7z': 'archive',
  tar: 'archive',
  gz: 'archive',
  bz2: 'archive',
  xz: 'archive',
  tgz: 'archive',
  // 代码文本
  js: 'text',
  mjs: 'text',
  cjs: 'text',
  ts: 'text',
  jsx: 'text',
  tsx: 'text',
  vue: 'text',
  json: 'text',
  html: 'text',
  css: 'text',
  less: 'text',
  scss: 'text',
  xml: 'text',
  yml: 'text',
  yaml: 'text',
  toml: 'text',
  ini: 'text',
  py: 'text',
  go: 'text',
  rs: 'text',
  java: 'text',
  kt: 'text',
  c: 'text',
  cpp: 'text',
  h: 'text',
  hpp: 'text',
  sh: 'text',
  sql: 'text',
  log: 'text',
};

/**
 * 嗅探出来的真实类型。
 *
 * `executable` 与 `unknown` 是两个**必须单独存在**的取值：
 * 前者用于明确拒绝可执行文件，后者用于「扩展名说它是图片、内容却谁也不像」的情况。
 */
export type SniffedKind =
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'webp'
  | 'svg'
  | 'pdf'
  | 'zip'
  | 'gzip'
  | 'bzip2'
  | 'xz'
  | 'rar'
  | '7z'
  | 'executable'
  | 'text'
  | 'unknown';

/** 各扩展名「可接受的嗅探结果」 */
const EXPECTED_KINDS: Record<string, SniffedKind[]> = {
  png: ['png'],
  jpg: ['jpeg'],
  jpeg: ['jpeg'],
  gif: ['gif'],
  webp: ['webp'],
  svg: ['svg'],
  pdf: ['pdf'],
  // docx / xlsx / pptx / epub / odt 本质都是 zip 容器
  docx: ['zip'],
  xlsx: ['zip'],
  pptx: ['zip'],
  epub: ['zip'],
  odt: ['zip'],
  ods: ['zip'],
  odp: ['zip'],
  zip: ['zip'],
  gz: ['gzip'],
  tgz: ['gzip'],
  bz2: ['bzip2'],
  xz: ['xz'],
  rar: ['rar'],
  '7z': ['7z'],
};

/** 内容必须是纯文本的扩展名（含代码、md、txt、csv、老式二进制 Office 文档不在此列） */
const TEXT_EXTENSIONS = new Set([
  'md',
  'txt',
  'csv',
  ...Object.entries(EXTENSION_CATEGORY)
    .filter(([, category]) => category === 'text')
    .map(([ext]) => ext),
]);

/**
 * 取文件扩展名（小写、不含点）。
 *
 * @param fileName 文件名
 * @returns 扩展名；没有扩展名或不合法时返回空串
 */
export function extensionOf(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() ?? fileName;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';

  const ext = base.slice(dot + 1).toLowerCase();
  // 只接受纯字母数字（含 `7z` 这类以数字开头的）：`a.png.exe ` 这类畸形名不该有产物
  return /^[a-z0-9]{1,10}$/.test(ext) ? ext : '';
}

/**
 * 判断扩展名是否在白名单内。
 *
 * @param ext 扩展名（小写、不含点）
 * @returns 是否允许
 */
export function isExtensionAllowed(ext: string): boolean {
  return ext in EXTENSION_CATEGORY;
}

/**
 * 取扩展名所属大类。
 *
 * @param ext 扩展名（小写、不含点）
 * @returns 大类；不在白名单内返回 null
 */
export function categoryOf(ext: string): FileCategory | null {
  return EXTENSION_CATEGORY[ext] ?? null;
}

/**
 * 取白名单里的全部扩展名（供界面展示「支持的格式」）。
 *
 * @returns 扩展名数组
 */
export function allowedExtensions(): string[] {
  return Object.keys(EXTENSION_CATEGORY).sort();
}

/**
 * 判断字节序列是否是**二进制可执行文件**。
 *
 * 只认二进制格式，**刻意不含 `#!`（shebang）与 `@echo off`**：
 * `.sh` / `.py` 这类文本脚本本身就在白名单的「代码文本」类里，
 * 把它们判成可执行文件会导致「合法文件被自己拒掉」。
 * 而文本脚本改名成 `.png` 也过不了后面的类型匹配（嗅探结果是 text），
 * 因此不靠这一层兜。
 *
 * @param head 文件开头若干字节
 * @returns 是否是可执行文件
 */
function looksExecutable(head: Uint8Array): boolean {
  const startsWith = (...bytes: number[]): boolean =>
    bytes.every((byte, index) => head[index] === byte);

  // Windows PE / DOS
  if (startsWith(0x4d, 0x5a)) return true;
  // Linux ELF
  if (startsWith(0x7f, 0x45, 0x4c, 0x46)) return true;
  // Mach-O（大小端两种）与 Java class
  if (startsWith(0xcf, 0xfa, 0xed, 0xfe) || startsWith(0xfe, 0xed, 0xfa)) return true;
  if (startsWith(0xca, 0xfe, 0xba, 0xbe)) return true;

  return false;
}

/**
 * 按文件头嗅探真实类型。
 *
 * @param head 文件开头的字节（建议至少 512 字节，不足也能工作）
 * @returns 嗅探结果
 *
 * @example
 * sniffKind(pngBytes); // => 'png'
 * sniffKind(exeBytes); // => 'executable'
 */
export function sniffKind(head: Uint8Array): SniffedKind {
  if (head.length === 0) return 'unknown';

  if (looksExecutable(head)) return 'executable';

  const startsWith = (...bytes: number[]): boolean =>
    bytes.every((byte, index) => head[index] === byte);

  // ---- 图片 ----
  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (startsWith(0xff, 0xd8, 0xff)) return 'jpeg';
  if (startsWith(0x47, 0x49, 0x46, 0x38)) return 'gif'; // GIF8
  // WebP：RIFF....WEBP
  if (
    startsWith(0x52, 0x49, 0x46, 0x46) &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50
  ) {
    return 'webp';
  }

  // ---- 文档 ----
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return 'pdf'; // %PDF

  // ---- 压缩包 ----
  if (startsWith(0x50, 0x4b, 0x03, 0x04) || startsWith(0x50, 0x4b, 0x05, 0x06)) return 'zip';
  if (startsWith(0x1f, 0x8b)) return 'gzip';
  if (startsWith(0x42, 0x5a, 0x68)) return 'bzip2'; // BZh
  if (startsWith(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00)) return 'xz';
  if (startsWith(0x52, 0x61, 0x72, 0x21)) return 'rar'; // Rar!
  if (startsWith(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return '7z';

  // ---- 文本类 ----
  const decoded = new TextDecoder('utf-8', { fatal: true });
  let prefix: string;
  try {
    prefix = decoded.decode(head);
  } catch {
    // 解不成合法 UTF-8，说明是二进制 —— 但不是已知格式
    return 'unknown';
  }

  // SVG 本质是 XML 文本，因此要先在文本里认它，而不是靠扩展名
  const normalized = prefix.trimStart().toLowerCase();
  if (
    normalized.startsWith('<svg') ||
    (normalized.startsWith('<?xml') && normalized.includes('<svg'))
  ) {
    return 'svg';
  }

  // NUL 字节几乎只出现在二进制里；文本文件（哪怕是 UTF-16）也不该在开头就有
  if (head.includes(0x00)) return 'unknown';

  return 'text';
}

/**
 * 综合扩展名与内容做上传校验。
 *
 * 判定顺序是刻意的：
 * 1. 先查白名单（把 99% 的垃圾挡在解析之外）；
 * 2. **再单独判定可执行文件**，命中即拒 —— 这一步必须在扩展名比对之前，
 *    否则 `.exe` 改名成 `.png` 会走到「图片期望 png、嗅探得 executable」，
 *    虽然也会被拒，但错误信息会误导成「类型不匹配」而非「不允许可执行文件」；
 * 3. 最后才做扩展名与内容的匹配。
 *
 * @param fileName 原始文件名
 * @param head 文件开头若干字节
 * @returns 判定结果（`ok` 为 false 时给出原因与错误码）
 */
export function validateUpload(
  fileName: string,
  head: Uint8Array,
):
  | { ok: true; ext: string; category: FileCategory; sniffed: SniffedKind }
  | { ok: false; reason: 'extension' | 'executable' | 'mismatch'; message: string } {
  const ext = extensionOf(fileName);

  if (!ext || !isExtensionAllowed(ext)) {
    return {
      ok: false,
      reason: 'extension',
      message: ext ? `不支持的文件类型 .${ext}` : '文件缺少可识别的扩展名',
    };
  }

  const sniffed = sniffKind(head);

  // 这一步与扩展名无关：可执行文件无论叫什么名字都不收
  if (sniffed === 'executable') {
    return { ok: false, reason: 'executable', message: '不允许上传可执行文件' };
  }

  const expected = EXPECTED_KINDS[ext];

  if (expected) {
    if (!expected.includes(sniffed)) {
      return {
        ok: false,
        reason: 'mismatch',
        message: `文件内容与扩展名不符（.${ext} 的实际类型是 ${sniffed}）`,
      };
    }
  } else if (TEXT_EXTENSIONS.has(ext)) {
    // 文本类扩展名无法靠 magic 精确判定，但至少要确认「它确实是文本」——
    // 这样 `.md` 里塞一个 zip 会被拦下
    if (sniffed !== 'text') {
      return {
        ok: false,
        reason: 'mismatch',
        message: `文件内容不是文本，与扩展名 .${ext} 不符`,
      };
    }
  }
  // 其余情况（tar、老式 doc/xls/ppt）：内容没有可靠 magic，只能以扩展名为准，
  // 但仍受「不是可执行文件」这条硬约束保护

  return { ok: true, ext, category: categoryOf(ext) ?? 'document', sniffed };
}

/**
 * 净化原始文件名（仅用于**存储与展示**，不参与路径拼接）。
 *
 * 即使落盘路径永远不使用它，也必须净化：这个名字会进数据库、
 * 进界面、进 `Content-Disposition` 响应头，任何一环都可能被利用。
 *
 * @param raw 原始文件名
 * @returns 安全的文件名
 */
export function sanitizeFileName(raw: string): string {
  // 去掉目录部分：`../../etc/passwd` → `passwd`
  const base = raw.split(/[/\\]/).pop() ?? '';

  const cleaned = base
    /*
     * 控制字符（含 NUL）与 DEL。
     *
     * 这里**就是要**匹配控制字符，因此关掉 `no-control-regex` ——
     * 该规则防的是「正则里不小心混进了控制字符」，
     * 而本行的目的恰恰是清除它们（NUL 能让文件名校验与实际路径不一致，
     * 换行则会在响应头里制造注入点）。
     */
    // eslint-disable-next-line no-control-regex -- 见上：清除控制字符正是本行的目的
    .replace(/[\u0000-\u001f\u007f]/g, '')
    // 在 macOS / Windows 上非法的字符
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    // 开头的点会被当成隐藏文件；`.` 与 `..` 更是特殊目录名
    .replace(/^\.+/, '');

  if (!cleaned) return '未命名文件';

  // 多数文件系统的单段名上限是 255 字节；给扩展名留出余量
  return cleaned.length > 200 ? cleaned.slice(0, 200) : cleaned;
}

/**
 * 构造安全的 `Content-Disposition` 头。
 *
 * ⚠️ 用户文件名里若混入 `\r\n`，直接拼进响应头就是**响应头注入**：
 * 攻击者可以借此伪造额外的响应头甚至响应体。因此：
 * 1. 先剥掉所有控制字符；
 * 2. 再按 RFC 5987 用 `filename*=UTF-8''<百分号编码>` 输出非 ASCII 名，
 *    同时给一个纯 ASCII 的 `filename=` 兜底（老客户端只认后者）。
 *
 * @param fileName 文件名（应已过 `sanitizeFileName`，这里再兜一次）
 * @param disposition 处置方式
 * @returns 完整的响应头值
 */
export function buildContentDisposition(
  fileName: string,
  disposition: 'inline' | 'attachment',
): string {
  const safe = sanitizeFileName(fileName).replace(/[\r\n]/g, '');

  // 兜底用的 ASCII 版本：非 ASCII 字符转成 `_`，引号与反斜杠转义
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');

  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/**
 * 扩展名 → 权威 MIME。
 *
 * ⚠️ 这张表存在的意义是**不把客户端声明的 Content-Type 写进响应头**。
 * 客户端声明可以被随意伪造，若原样回显，一个 `.svg` 只要声明成 `image/png`
 * 就能让浏览器按图片渲染、却执行其中的脚本。
 * 因此响应头的类型一律查这张表，查不到就退回 `application/octet-stream`。
 */
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  rtf: 'application/rtf',
  epub: 'application/epub+zip',
  md: 'text/markdown',
  txt: 'text/plain',
  csv: 'text/csv',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
  json: 'application/json',
  html: 'text/html',
  xml: 'application/xml',
  yml: 'text/yaml',
  yaml: 'text/yaml',
  toml: 'text/plain',
  js: 'text/javascript',
  mjs: 'text/javascript',
  cjs: 'text/javascript',
  ts: 'text/plain',
  jsx: 'text/plain',
  tsx: 'text/plain',
  vue: 'text/plain',
  css: 'text/css',
  less: 'text/plain',
  scss: 'text/plain',
  py: 'text/plain',
  go: 'text/plain',
  rs: 'text/plain',
  java: 'text/plain',
  kt: 'text/plain',
  c: 'text/plain',
  cpp: 'text/plain',
  h: 'text/plain',
  hpp: 'text/plain',
  sh: 'text/plain',
  sql: 'text/plain',
  ini: 'text/plain',
  log: 'text/plain',
};

/**
 * 取扩展名对应的权威 MIME。
 *
 * @param ext 扩展名（小写、不含点）
 * @returns MIME 类型；未知类型返回 `application/octet-stream`
 */
export function mimeForExtension(ext: string): string {
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

/**
 * 判断某扩展名是否允许**内联**渲染（`Content-Disposition: inline`）。
 *
 * ⚠️ SVG 必须排除。SVG 是 XML，可以内嵌 `<script>`，
 * 内联渲染等于在我们的源上执行用户上传的脚本 —— CSP 也拦不住内联脚本。
 * 因此 SVG 一律强制 `attachment` 下载，界面上也不给缩略图。
 *
 * @param ext 扩展名（小写、不含点）
 * @returns 是否允许内联
 */
export function isInlineAllowed(ext: string): boolean {
  return (
    ext === 'png' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'gif' ||
    ext === 'webp' ||
    ext === 'pdf'
  );
}
