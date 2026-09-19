/**
 * 图片压缩的决策逻辑（纯函数，无 canvas、无 IO）。
 *
 * 浏览器的 canvas 编解码是副作用，无法单测；这里只放
 * 「算错了整个界面就错」的部分：缩放几何、压缩收益、输出命名与格式决策。
 * 编解码本身留在 web 组件里（`createImageBitmap` + `canvas.toBlob`）。
 */

/** 等比缩放结果 */
export interface FitLimitResult {
  /** 目标宽（px） */
  width: number;
  /** 目标高（px） */
  height: number;
  /** 是否发生了缩放（false = 原图已在限内，原样返回） */
  scaled: boolean;
}

/**
 * 等比缩放：把 width×height 缩进 maxSide 限内（只缩不放）。
 *
 * 「只缩不放」是刻意的：压缩工具放大一张小图只会让文件更大、画质更糊，
 * 用户填 800 而图只有 400 宽时，正确行为是保持 400。
 *
 * @param width 原始宽（px，正数）
 * @param height 原始高（px，正数）
 * @param maxSide 最大边长（px，正数）
 * @returns 目标尺寸与是否发生了缩放
 * @throws Error 当任一参数不是正的有限数字
 */
export function fitIntoLimit(width: number, height: number, maxSide: number): FitLimitResult {
  const params: Array<[string, number]> = [
    ['width', width],
    ['height', height],
    ['maxSide', maxSide],
  ];
  for (const [name, value] of params) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} 必须是正的有限数字，收到的是 ${value}`);
    }
  }

  const longest = Math.max(width, height);
  if (longest <= maxSide) {
    return { width, height, scaled: false };
  }

  const ratio = maxSide / longest;
  return {
    // round 后可能因浮点误差出现 0，钳到 1 保证尺寸合法
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
    scaled: true,
  };
}

/**
 * 压缩节省的百分比：`savedPercent(100_000, 30_000)` → `70`。
 *
 * 可为负（压缩后反而更大 —— 小图转 JPEG 很常见）；
 * 是否「原样保留」由调用方按 `after >= before` 判断，这里不做截断，
 * 截断了调用方就再也看不到真实的负收益。
 *
 * @param before 压缩前字节数（正数）
 * @param after 压缩后字节数（非负数）
 * @returns 节省百分比（一位小数，如 `70`、`-12.5`）
 * @throws Error 当 before 不是正数或 after 不是非负数
 */
export function savedPercent(before: number, after: number): number {
  if (!Number.isFinite(before) || before <= 0) {
    throw new Error(`before 必须是正数，收到的是 ${before}`);
  }
  if (!Number.isFinite(after) || after < 0) {
    throw new Error(`after 必须是非负数，收到的是 ${after}`);
  }

  return Math.round((1 - after / before) * 1000) / 10;
}

/**
 * 生成压缩输出名：`photo.jpg` → `photo-min.webp`。
 *
 * 与 PDF 工具的命名策略一致 —— 产物锚定源文件名，`-min` 后缀标记压缩产物。
 * 这里剥的是**任意**扩展名（图片格式比 PDF 多），净化规则与 `pdfNameStem` 相同。
 *
 * @param sourceName 源文件名（可能带路径与非法字符）
 * @param ext 输出扩展名（`jpg` / `png` / `webp`，可带点）
 * @returns 如 `photo-min.webp`
 */
export function buildCompressedImageName(sourceName: string, ext: string): string {
  // 浏览器的 File.name 不含路径，但按「来源不可信」处理：剥掉目录段再净化
  const base = (sourceName.split(/[/\\]/).pop() ?? '').replace(/[<>:"|?*]/g, '_').trim();
  const stem = base.replace(/\.[a-z0-9]+$/i, '').trim() || '未命名';
  const cleanExt = ext.trim().replace(/^\./, '').toLowerCase() || 'jpg';

  return `${stem}-min.${cleanExt}`;
}

/** canvas 可编码的输出 MIME（浏览器 canvas.toBlob 支持的三种位图） */
export type EncodableMime = 'image/png' | 'image/jpeg' | 'image/webp';

/** 位图嗅探类型（`sniffKind` 图片分支中可被 canvas 解码的四种） */
export type BitmapKind = 'png' | 'jpeg' | 'gif' | 'webp';

/**
 * 「跟随原格式」的输出 MIME 决策。
 *
 * canvas 能编码 PNG / JPEG / WebP，编不了 GIF —— GIF（动图）只能取首帧
 * 落成静态图，回退 JPEG（照片型压缩率最好；转 PNG 会把照片撑得巨大）。
 *
 * @param kind 嗅探出的位图类型
 * @returns canvas 可编码的输出 MIME
 */
export function autoOutputMime(kind: BitmapKind): EncodableMime {
  switch (kind) {
    case 'png':
      return 'image/png';
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/jpeg';
  }
}
