import { describe, expect, it } from 'vitest';
import { imageSize } from '../src';

/**
 * 构造字节数组。
 *
 * @param values 字节序列（可用字符串表示 ASCII）
 * @returns 字节数组
 */
function toBytes(values: Array<number | string>): Uint8Array {
  const out: number[] = [];
  for (const value of values) {
    if (typeof value === 'number') out.push(value);
    else for (const char of value) out.push(char.charCodeAt(0));
  }
  return new Uint8Array(out);
}

/**
 * 大端序写入。
 *
 * @param value 整数
 * @param length 字节数
 * @returns 字节数组
 */
function be(value: number, length: number): number[] {
  const out: number[] = [];
  for (let index = length - 1; index >= 0; index -= 1) out.push((value >> (index * 8)) & 0xff);
  return out;
}

/**
 * 小端序写入。
 *
 * @param value 整数
 * @param length 字节数
 * @returns 字节数组
 */
function le(value: number, length: number): number[] {
  const out: number[] = [];
  for (let index = 0; index < length; index += 1) out.push((value >> (index * 8)) & 0xff);
  return out;
}

/**
 * 构造 PNG 头部。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function png(width: number, height: number): Uint8Array {
  return toBytes([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...be(13, 4),
    'IHDR',
    ...be(width, 4),
    ...be(height, 4),
    8,
    6,
    0,
    0,
    0,
  ]);
}

/**
 * 构造 GIF 头部。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function gif(width: number, height: number): Uint8Array {
  return toBytes(['GIF89a', ...le(width, 2), ...le(height, 2), 0xf7, 0x00, 0x00]);
}

/**
 * 构造 JPEG 头部（APP0 段 + SOF0 段）。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function jpeg(width: number, height: number): Uint8Array {
  return toBytes([
    0xff,
    0xd8,
    // APP0：标记 + 长度 16 + 14 字节数据
    0xff,
    0xe0,
    ...be(16, 2),
    ...new Array<number>(14).fill(0),
    // SOF0：标记 + 长度 + 精度 + 高 + 宽
    0xff,
    0xc0,
    ...be(17, 2),
    8,
    ...be(height, 2),
    ...be(width, 2),
    3,
    // 后面是组件信息，解析到这里已经够了
    ...new Array<number>(9).fill(0),
  ]);
}

/**
 * 构造 WebP（有损 VP8）头部。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function webpLossy(width: number, height: number): Uint8Array {
  return toBytes([
    'RIFF',
    ...le(0, 4),
    'WEBP',
    'VP8 ',
    ...le(0, 4),
    // 帧标签 3 字节 + 同步码 3 字节
    0x00,
    0x00,
    0x00,
    0x9d,
    0x01,
    0x2a,
    ...le(width, 2),
    ...le(height, 2),
  ]);
}

/**
 * 构造 WebP（无损 VP8L）头部。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function webpLossless(width: number, height: number): Uint8Array {
  // 14 位宽 + 14 位高，各减 1 后打包成 32 位小端
  const bits = (width - 1) | ((height - 1) << 14);
  return toBytes(['RIFF', ...le(0, 4), 'WEBP', 'VP8L', ...le(0, 4), 0x2f, ...le(bits, 4)]);
}

/**
 * 构造 WebP（扩展 VP8X）头部。
 *
 * @param width 宽
 * @param height 高
 * @returns 字节数组
 */
function webpExtended(width: number, height: number): Uint8Array {
  return toBytes([
    'RIFF',
    ...le(0, 4),
    'WEBP',
    'VP8X',
    ...le(10, 4),
    0x00,
    0x00,
    0x00,
    0x00,
    ...le(width - 1, 3),
    ...le(height - 1, 3),
  ]);
}

describe('imageSize · 图片尺寸解析', () => {
  it('解析 PNG', () => {
    expect(imageSize(png(1200, 630))).toEqual({ width: 1200, height: 630 });
  });

  it('解析 GIF（小端序）', () => {
    expect(imageSize(gif(320, 240))).toEqual({ width: 320, height: 240 });
  });

  it('解析 JPEG（需要走过 APP0 段才到 SOF0）', () => {
    expect(imageSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 });
  });

  it('解析 WebP 的三种子格式', () => {
    expect(imageSize(webpLossy(800, 600))).toEqual({ width: 800, height: 600 });
    expect(imageSize(webpLossless(1024, 768))).toEqual({ width: 1024, height: 768 });
    expect(imageSize(webpExtended(1920, 1080))).toEqual({ width: 1920, height: 1080 });
  });

  it('大尺寸图片不被截断（JPEG 最大 65535）', () => {
    expect(imageSize(jpeg(65535, 4000))).toEqual({ width: 65535, height: 4000 });
    expect(imageSize(png(4096, 4096))).toEqual({ width: 4096, height: 4096 });
  });

  it('JPEG 跳过多个前置段后仍能找到 SOF', () => {
    const many = toBytes([
      0xff,
      0xd8,
      0xff,
      0xe0,
      ...be(6, 2),
      0x00,
      0x00,
      0x00,
      0x00,
      0xff,
      0xdb,
      ...be(6, 2),
      0x00,
      0x00,
      0x00,
      0x00,
      0xff,
      0xc4,
      ...be(6, 2),
      0x00,
      0x00,
      0x00,
      0x00, // DHT 挤在 SOF 区间但**不是** SOF
      0xff,
      0xc0,
      ...be(17, 2),
      8,
      ...be(300, 2),
      ...be(500, 2),
      3,
      ...new Array<number>(9).fill(0),
    ]);
    expect(imageSize(many)).toEqual({ width: 500, height: 300 });
  });

  it('SVG 这类矢量图返回 null（没有像素尺寸）', () => {
    const svg = toBytes([
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>',
    ]);
    expect(imageSize(svg)).toBeNull();
  });

  it('非图片返回 null', () => {
    expect(imageSize(toBytes(['%PDF-1.7', ...new Array<number>(40).fill(0)]))).toBeNull();
    expect(imageSize(toBytes([...be(0, 4), ...new Array<number>(40).fill(0)]))).toBeNull();
  });

  it('★ 字节不足时返回 null 而不是抛错（截断的文件头很常见）', () => {
    expect(imageSize(new Uint8Array(0))).toBeNull();
    expect(imageSize(new Uint8Array(10))).toBeNull();
    // 只给了 PNG 签名，没有 IHDR
    expect(
      imageSize(toBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0, 0, 0, 0])),
    ).toBeNull();
  });

  it('★ 恶意构造的段长度不会导致死循环或越界', () => {
    // 段长度声明为 0：必须立即放弃，否则 offset 不前进就成了死循环
    const zeroLength = toBytes([
      0xff,
      0xd8,
      0xff,
      0xc0,
      0x00,
      0x00,
      ...new Array<number>(40).fill(0),
    ]);
    expect(imageSize(zeroLength)).toBeNull();

    // 段长度巨大，直接冲出数据边界
    const huge = toBytes([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, ...new Array<number>(40).fill(0)]);
    expect(imageSize(huge)).toBeNull();
  });

  it('宽或高为 0 视为无效', () => {
    expect(imageSize(png(0, 100))).toBeNull();
    expect(imageSize(gif(100, 0))).toBeNull();
  });
});
