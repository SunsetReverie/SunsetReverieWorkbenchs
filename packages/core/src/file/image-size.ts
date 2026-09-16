/**
 * 从文件头解析图片尺寸（不依赖任何图像库）。
 *
 * 为什么值得自己写：`files.width/height` 两列在数据库设计里是写明的，
 * 前端卡片栅格要靠它预留宽高比（否则图片加载完会把整页顶下去）。
 * 而完整的图像处理库动辄几 MB，只为读两个整数去引它并不划算。
 *
 * 全部是纯函数：给同样的字节出同样的结果，因此可以被穷举测试。
 * 解析不出来时返回 null，而不是抛错 —— 尺寸只是展示优化，缺了不该影响上传。
 */

/** 图片尺寸 */
export interface ImageSize {
  /** 宽（像素） */
  width: number;
  /** 高（像素） */
  height: number;
}

/**
 * 安全地取第 index 个字节。
 *
 * 包一层是因为 tsconfig 开了 `noUncheckedIndexedAccess`，
 * 直接下标会得到 `number | undefined`，每个调用点都写 `?? 0` 太吵。
 *
 * @param bytes 字节数组
 * @param index 下标
 * @returns 字节值；越界返回 -1
 */
function at(bytes: Uint8Array, index: number): number {
  return bytes[index] ?? -1;
}

/**
 * 读大端序无符号整数。
 *
 * @param bytes 字节数组
 * @param offset 起始下标
 * @param length 字节数
 * @returns 整数值
 */
function readUintBE(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let index = 0; index < length; index += 1)
    value = value * 256 + Math.max(at(bytes, offset + index), 0);
  return value;
}

/**
 * 读小端序无符号整数。
 *
 * @param bytes 字节数组
 * @param offset 起始下标
 * @param length 字节数
 * @returns 整数值
 */
function readUintLE(bytes: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let index = length - 1; index >= 0; index -= 1) {
    value = value * 256 + Math.max(at(bytes, offset + index), 0);
  }
  return value;
}

/**
 * 解析 JPEG 尺寸。
 *
 * JPEG 没有固定偏移，必须顺着段（segment）走到 SOF 标记：
 * 每个段以 `FF <marker> <2 字节长度> <数据>` 组成，
 * 而 SOF 段的数据里第 3~6 字节正是高与宽。
 *
 * @param bytes 文件头字节
 * @returns 尺寸；未找到 SOF 返回 null
 */
function jpegSize(bytes: Uint8Array): ImageSize | null {
  let offset = 2;

  while (offset + 9 < bytes.length) {
    if (at(bytes, offset) !== 0xff) {
      // 段边界错位时前移一个字节重新找同步字，
      // 而不是直接放弃：有些相机写入的 JPEG 前部带少量填充
      offset += 1;
      continue;
    }

    const marker = at(bytes, offset + 1);

    // 连续的 FF 是填充字节
    if (marker === 0xff) {
      offset += 1;
      continue;
    }

    // 无长度字段的独立标记：RST0~RST7 与 SOI/EOI
    if (marker >= 0xd0 && marker <= 0xd9) {
      offset += 2;
      continue;
    }

    const length = (at(bytes, offset + 2) << 8) | at(bytes, offset + 3);
    if (length < 2) return null;

    // SOF0~SOF15，但要排除 DHT(C4) / JPG(C8) / DAC(CC) —— 它们挤在这个区间里却不是 SOF
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;

    if (isSof) {
      const height = (at(bytes, offset + 5) << 8) | at(bytes, offset + 6);
      const width = (at(bytes, offset + 7) << 8) | at(bytes, offset + 8);
      return width > 0 && height > 0 ? { width, height } : null;
    }

    offset += 2 + length;
  }

  return null;
}

/**
 * 解析 WebP 尺寸（三种子格式各有各的存法）。
 *
 * @param bytes 文件头字节
 * @returns 尺寸；无法识别返回 null
 */
function webpSize(bytes: Uint8Array): ImageSize | null {
  const fourCC = String.fromCharCode(at(bytes, 12), at(bytes, 13), at(bytes, 14), at(bytes, 15));

  if (fourCC === 'VP8 ') {
    // 有损：宽高是 14 位小端（高 2 位是缩放系数），位于帧头之后
    const width = readUintLE(bytes, 26, 2) & 0x3fff;
    const height = readUintLE(bytes, 28, 2) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (fourCC === 'VP8L') {
    // 无损：宽度 14 位 + 高度 14 位，紧接 1 字节签名之后
    const bits = readUintLE(bytes, 21, 4);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (fourCC === 'VP8X') {
    // 扩展格式：24 位小端，存的是「尺寸 - 1」
    const width = readUintLE(bytes, 24, 3) + 1;
    const height = readUintLE(bytes, 27, 3) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  return null;
}

/**
 * 从文件头解析图片尺寸。
 *
 * 支持白名单内的位图格式：PNG / JPEG / GIF / WebP。
 * SVG 是矢量图，没有像素尺寸，返回 null。
 *
 * @param head 文件开头若干字节（建议至少 512 字节）
 * @returns 尺寸；格式不支持或数据不足时返回 null
 *
 * @example
 * imageSize(pngBytes); // => { width: 1200, height: 630 }
 */
export function imageSize(head: Uint8Array): ImageSize | null {
  /*
   * ⚠️ 这里**不能**写一句统一的「字节数不足则返回 null」的长度门槛。
   * 各家格式所需长度差别很大（GIF 只要 10 字节，PNG 要 24），
   * 按最长的那家定门槛会把最短的那家整个废掉 —— 而且不报错，只是永远返回 null。
   *
   * 因此只在最外层拦一个「连格式签名都读不全」的下限，
   * 具体长度由各解析分支自己判断：越界读取经 `at()` 得到 -1，
   * 算出来的尺寸必然无效，最终自然返回 null。
   */
  if (head.length < 10) return null;

  // PNG：IHDR 紧跟在 8 字节签名 + 4 字节长度 + 4 字节类型之后
  if (
    at(head, 0) === 0x89 &&
    at(head, 1) === 0x50 &&
    at(head, 2) === 0x4e &&
    at(head, 3) === 0x47
  ) {
    const width = readUintBE(head, 16, 4);
    const height = readUintBE(head, 20, 4);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // GIF：逻辑屏幕描述符在固定偏移，小端 16 位
  if (String.fromCharCode(at(head, 0), at(head, 1), at(head, 2)) === 'GIF') {
    const width = readUintLE(head, 6, 2);
    const height = readUintLE(head, 8, 2);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  // JPEG
  if (at(head, 0) === 0xff && at(head, 1) === 0xd8) return jpegSize(head);

  // WebP：RIFF....WEBP
  if (
    String.fromCharCode(at(head, 0), at(head, 1), at(head, 2), at(head, 3)) === 'RIFF' &&
    String.fromCharCode(at(head, 8), at(head, 9), at(head, 10), at(head, 11)) === 'WEBP'
  ) {
    return webpSize(head);
  }

  return null;
}
