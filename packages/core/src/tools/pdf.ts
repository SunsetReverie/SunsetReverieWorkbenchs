/**
 * PDF 工具的纯逻辑层：页范围解析、拆分分组、输出命名、页面几何。
 *
 * ## 为什么只有「决策逻辑」在 core
 *
 * PDF 的读写依赖 `@cantoo/pdf-lib`（约 100KB gzip），它只装在 web，
 * 且在用户真正点击「生成」时才动态加载 —— core 的零依赖约束不为它破例。
 * 但「输入 `1-3,5` 到底对应哪些页」「输出文件叫什么」「图片在 A4 上放多大」
 * 这些**决策逻辑**是纯函数：算错了，生成的 PDF 就错了，而且错得无声无息 ——
 * 因此必须进 core 被单测穷举，而不是埋在组件的回调里。
 */

/** PDF 页面单边的硬上限：ISO 32000 规定页面任意一边不得超过 14400 pt（200 英寸） */
export const MAX_PAGE_SIDE_PT = 14400;

/** A4 页面尺寸（pt，1 pt = 1/72 英寸），与 pdf-lib 的 `PageSizes.A4` 一致 */
export const A4_PAGE_SIZE = { width: 595.28, height: 841.89 } as const;

/** 页范围解析结果 */
export type PageRangesResult = { ok: true; pages: number[] } | { ok: false; error: string };

/**
 * 解析页范围表达式（1-based，含两端）。
 *
 * 支持三种写法的任意组合：单页 `5`、范围 `2-4`、逗号分隔（全角半角均可）。
 * 输出**去重升序** —— 「提取 3,1,2」的期望产物就是前 3 页，与输入顺序无关；
 * 要自定义页序属于「重排」，那是另一件事，不在这里偷偷支持。
 *
 * @param input 表达式，如 `1-3, 5`
 * @param totalPages 文档总页数（用于越界校验）
 * @returns 升序去重后的页码；语法或越界时给出可读原因
 */
export function parsePageRanges(input: string, totalPages: number): PageRangesResult {
  const text = input.trim();
  if (!text) return { ok: false, error: '请输入页码范围' };

  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { ok: false, error: '文档没有可用的页面' };
  }

  const pages = new Set<number>();

  // 全角逗号是中文输入法的高频副产品，顺手归一，不值得让用户为它返工
  for (const chunk of text.split(/[，,]/)) {
    const piece = chunk.trim();
    // 连续逗号产生的空段直接跳过：多打一个逗号不该让整次输入作废
    if (!piece) continue;

    const rangeMatch = /^(\d+)-(\d+)$/.exec(piece);

    if (rangeMatch) {
      const from = Number(rangeMatch[1]);
      const to = Number(rangeMatch[2]);

      if (from > to) {
        return { ok: false, error: `范围「${piece}」写反了（起点不能大于终点）` };
      }
      if (from < 1 || to > totalPages) {
        return { ok: false, error: `范围「${piece}」超出文档页数（共 ${totalPages} 页）` };
      }

      for (let page = from; page <= to; page += 1) pages.add(page);
      continue;
    }

    if (!/^\d+$/.test(piece)) {
      return { ok: false, error: `「${piece}」不是合法的页码` };
    }

    const page = Number(piece);
    if (page < 1 || page > totalPages) {
      return { ok: false, error: `页码 ${page} 超出文档页数（共 ${totalPages} 页）` };
    }

    pages.add(page);
  }

  if (pages.size === 0) return { ok: false, error: '没有解析到任何页码' };

  return { ok: true, pages: [...pages].sort((a, b) => a - b) };
}

/**
 * 求补集：从全部页里去掉指定页。
 *
 * 「删页」不单独实现 —— 它就是「提取其余页」，复用同一条 `copyPages` 链路，
 * 组件里只多一个「提取 / 删除」开关。
 *
 * @param pages 指定页（1-based，任意顺序、可重复）
 * @param totalPages 总页数
 * @returns 升序的其余页码
 */
export function complementPages(pages: number[], totalPages: number): number[] {
  const removed = new Set(pages);
  const result: number[] = [];

  for (let page = 1; page <= totalPages; page += 1) {
    if (!removed.has(page)) result.push(page);
  }

  return result;
}

/**
 * 把页码序列按固定大小分组（「每 N 页一拆」的分组方案）。
 *
 * @param pages 页码（1-based，按顺序传入）
 * @param size 每份页数（≥ 1）
 * @returns 分组结果（最后一份可能不满额）
 * @throws Error 当 `size` 不是正整数
 */
export function chunkPages(pages: number[], size: number): number[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error(`每份页数必须是正整数，收到的是 ${size}`);
  }

  const groups: number[][] = [];

  for (let index = 0; index < pages.length; index += size) {
    groups.push(pages.slice(index, index + size));
  }

  return groups;
}

/**
 * 提取并净化文件名主干：剥目录段、去扩展名、替换文件系统非法字符。
 *
 * 「PDF 转图片」等工具的产物命名都要锚定源文件名，
 * 净化规则只有一份 —— 抽出来共用，避免两处规则悄悄走样。
 *
 * @param sourceName 源文件名（可能带路径与非法字符）
 * @returns 干净的主干；剥完为空时回退为「未命名」
 */
export function pdfNameStem(sourceName: string): string {
  // 浏览器的 File.name 不含路径，但按「来源不可信」处理：剥掉目录段再净化
  const base = (sourceName.split(/[/\\]/).pop() ?? '').replace(/[<>:"|?*]/g, '_').trim();

  return base.replace(/\.pdf$/i, '').trim() || '未命名';
}

/**
 * 生成输出文件名：取源文件名去掉扩展名，拼上后缀再补 `.pdf`。
 *
 * 产物名锚定在源文件名上（`report.pdf` → `report-merged.pdf`），
 * 比统一的 `output.pdf` 好找 —— 下载目录里通常已经躺着一堆同名文件。
 *
 * @param sourceName 源文件名（取第一个文件的名字）
 * @param suffix 后缀，如 `merged`、`pages-1-3`
 * @returns 如 `report-merged.pdf`
 */
export function buildPdfOutputName(sourceName: string, suffix: string): string {
  const stem = pdfNameStem(sourceName);
  const cleanSuffix = suffix.trim().replace(/^[-_.]+/, '');

  return cleanSuffix ? `${stem}-${cleanSuffix}.pdf` : `${stem}.pdf`;
}

/**
 * 生成单页导出图片名：`report-page-3.png`。
 *
 * 页码编进文件名里，多页导出后在下载目录按名字排序就是页序
 * （页码不补零，10 会排在 2 前面 —— 对「按页找图」影响可忽略，
 * 补零反而让单页导出的名字难看）。
 *
 * @param sourceName 源 PDF 文件名
 * @param pageNumber 页码（1-based）
 * @param ext 扩展名（`png` / `jpg`，可带点）
 * @returns 如 `report-page-3.png`
 * @throws Error 当页码不是正整数
 */
export function buildPageImageName(sourceName: string, pageNumber: number, ext: string): string {
  if (!Number.isInteger(pageNumber) || pageNumber < 1) {
    throw new Error(`页码必须是正整数，收到的是 ${pageNumber}`);
  }

  const cleanExt = ext.trim().replace(/^\./, '').toLowerCase() || 'png';

  return `${pdfNameStem(sourceName)}-page-${pageNumber}.${cleanExt}`;
}

/**
 * 把输出 DPI 换算成 pdf.js 的渲染倍率。
 *
 * PDF 页面以 pt 计（1 pt = 1/72 英寸），渲染到位图时
 * 1 pt 对应 `dpi / 72` 个像素 —— 72 DPI 就是 1:1，300 DPI 约放大 4.17 倍。
 *
 * @param dpi 目标 DPI（≥ 1）
 * @returns 渲染倍率（`getViewport` 的 scale）
 * @throws Error 当 dpi 不是不小于 1 的有限数字
 */
export function scaleForDpi(dpi: number): number {
  if (!Number.isFinite(dpi) || dpi < 1) {
    throw new Error(`DPI 必须是不小于 1 的数字，收到的是 ${dpi}`);
  }

  return dpi / 72;
}

/**
 * 「跟随图片尺寸」模式的页面大小：1 px → 1 pt，超出规范上限时等比缩入。
 *
 * px 与 pt 按 72 dpi 等价（CSS 的习惯），截图类图片的版面比例最自然；
 * 超上限必须缩 —— 超过 14400 pt 的页面在多数阅读器里直接打不开，
 * 与其产出一个坏文件，不如悄悄缩到合法范围（比例不变，观感无损）。
 *
 * @param imageWidth 图片宽（px）
 * @param imageHeight 图片高（px）
 * @returns 页面尺寸（pt）
 * @throws Error 当宽高不是正数
 */
export function pdfPageSizeForImage(
  imageWidth: number,
  imageHeight: number,
): { width: number; height: number } {
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    throw new Error(`图片尺寸必须是正数，收到的是 ${imageWidth}×${imageHeight}`);
  }

  const scale = Math.min(1, MAX_PAGE_SIDE_PT / Math.max(imageWidth, imageHeight));

  return { width: imageWidth * scale, height: imageHeight * scale };
}

/** 图片在页面上的绘制矩形（PDF 坐标系：原点在**左下角**） */
export interface PlacedImageRect {
  /** 距页面左缘（pt） */
  x: number;
  /** 距页面下缘（pt） */
  y: number;
  /** 绘制宽（pt） */
  width: number;
  /** 绘制高（pt） */
  height: number;
}

/**
 * 计算图片在页面上的绘制矩形：contain 等比适配 + 居中。
 *
 * contain（而不是 cover）：工具的语义是「一张图一页，整图可见」，
 * 裁掉内容去填满页面是相册工具的事。
 *
 * @param imageWidth 图片宽（px）
 * @param imageHeight 图片高（px）
 * @param pageWidth 页面宽（pt）
 * @param pageHeight 页面高（pt）
 * @param margin 四周留白（pt，≥ 0）
 * @returns 绘制矩形（x/y 是左下角）
 * @throws Error 当图片宽高非正数，或留白大到内容区放不下任何东西
 */
export function fitImageIntoPage(
  imageWidth: number,
  imageHeight: number,
  pageWidth: number,
  pageHeight: number,
  margin: number,
): PlacedImageRect {
  if (
    !Number.isFinite(imageWidth) ||
    !Number.isFinite(imageHeight) ||
    imageWidth <= 0 ||
    imageHeight <= 0
  ) {
    throw new Error(`图片尺寸必须是正数，收到的是 ${imageWidth}×${imageHeight}`);
  }
  if (!Number.isFinite(margin) || margin < 0) {
    throw new Error(`留白必须是非负数，收到的是 ${margin}`);
  }

  const boxWidth = pageWidth - margin * 2;
  const boxHeight = pageHeight - margin * 2;

  if (boxWidth <= 0 || boxHeight <= 0) {
    throw new Error(`留白 ${margin}pt 超出页面（${pageWidth}×${pageHeight}pt）可容纳的范围`);
  }

  // 谁的「内容比 / 盒子比」更大，谁就是短板：按短板撑满，另一边按比例缩
  const scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;

  return {
    x: (pageWidth - width) / 2,
    y: (pageHeight - height) / 2,
    width,
    height,
  };
}
