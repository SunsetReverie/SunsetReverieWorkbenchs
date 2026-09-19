import { describe, expect, it } from 'vitest';
import { autoOutputMime, buildCompressedImageName, fitIntoLimit, savedPercent } from '../src';

describe('fitIntoLimit · 等比缩放', () => {
  it('超限的长边缩到 maxSide，短边等比跟随', () => {
    expect(fitIntoLimit(2000, 1000, 1000)).toEqual({ width: 1000, height: 500, scaled: true });
    expect(fitIntoLimit(1000, 2000, 1000)).toEqual({ width: 500, height: 1000, scaled: true });
    expect(fitIntoLimit(3000, 2000, 2000)).toEqual({ width: 2000, height: 1333, scaled: true });
  });

  it('已在限内时原样返回（只缩不放）', () => {
    expect(fitIntoLimit(400, 300, 800)).toEqual({ width: 400, height: 300, scaled: false });
    expect(fitIntoLimit(800, 800, 800)).toEqual({ width: 800, height: 800, scaled: false });
  });

  it('极端比例不产生 0 尺寸', () => {
    const result = fitIntoLimit(1_000_000, 1, 100);
    expect(result.width).toBe(100);
    expect(result.height).toBeGreaterThanOrEqual(1);
  });

  it('非法参数抛错', () => {
    expect(() => fitIntoLimit(0, 100, 800)).toThrow();
    expect(() => fitIntoLimit(100, -1, 800)).toThrow();
    expect(() => fitIntoLimit(100, 100, 0)).toThrow();
    expect(() => fitIntoLimit(Number.NaN, 100, 800)).toThrow();
  });
});

describe('savedPercent · 压缩收益', () => {
  it('常规节省取一位小数', () => {
    expect(savedPercent(100_000, 30_000)).toBe(70);
    expect(savedPercent(1000, 333)).toBe(66.7);
    expect(savedPercent(100, 100)).toBe(0);
  });

  it('压缩后更大时返回负数（不截断）', () => {
    expect(savedPercent(1000, 1250)).toBe(-25);
  });

  it('非法参数抛错', () => {
    expect(() => savedPercent(0, 100)).toThrow();
    expect(() => savedPercent(100, -1)).toThrow();
    expect(() => savedPercent(Number.NaN, 100)).toThrow();
  });
});

describe('buildCompressedImageName · 压缩输出名', () => {
  it('剥任意扩展名并加 -min 后缀', () => {
    expect(buildCompressedImageName('photo.jpg', 'webp')).toBe('photo-min.webp');
    expect(buildCompressedImageName('screenshot.old.png', '.JPG')).toBe('screenshot.old-min.jpg');
    expect(buildCompressedImageName('/tmp/a/图 片.webp', '')).toBe('图 片-min.jpg');
  });

  it('非法字符净化与空主干回退', () => {
    expect(buildCompressedImageName('a<b>.png', 'jpg')).toBe('a_b_-min.jpg');
    expect(buildCompressedImageName('.png', 'jpg')).toBe('未命名-min.jpg');
  });
});

describe('autoOutputMime · 跟随原格式决策', () => {
  it('可编码格式保持原样，GIF 回退 JPEG', () => {
    expect(autoOutputMime('png')).toBe('image/png');
    expect(autoOutputMime('jpeg')).toBe('image/jpeg');
    expect(autoOutputMime('webp')).toBe('image/webp');
    expect(autoOutputMime('gif')).toBe('image/jpeg');
  });
});
