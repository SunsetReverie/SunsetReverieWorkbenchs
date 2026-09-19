import { describe, expect, it } from 'vitest';
import {
  A4_PAGE_SIZE,
  MAX_PAGE_SIDE_PT,
  buildPageImageName,
  buildPdfOutputName,
  chunkPages,
  complementPages,
  fitImageIntoPage,
  parsePageRanges,
  pdfNameStem,
  pdfPageSizeForImage,
  scaleForDpi,
} from '../src';

describe('★ 页范围解析', () => {
  it('展开单页、范围与混合写法', () => {
    const single = parsePageRanges('5', 10);
    expect(single.ok && single.pages).toEqual([5]);

    const range = parsePageRanges('2-4', 10);
    expect(range.ok && range.pages).toEqual([2, 3, 4]);

    const mixed = parsePageRanges('1-3, 5, 8-9', 10);
    expect(mixed.ok && mixed.pages).toEqual([1, 2, 3, 5, 8, 9]);
  });

  it('全角逗号与多余空白、连续逗号都宽容处理', () => {
    const result = parsePageRanges('1，2 ,  ,3', 10);
    expect(result.ok && result.pages).toEqual([1, 2, 3]);
  });

  it('输出去重升序，与输入顺序无关', () => {
    const result = parsePageRanges('9, 1-3, 2', 10);
    expect(result.ok && result.pages).toEqual([1, 2, 3, 9]);
  });

  it('非法输入给出可读原因', () => {
    expect(parsePageRanges('', 10).ok).toBe(false);
    expect(parsePageRanges('   ', 10).ok).toBe(false);

    const reversed = parsePageRanges('5-3', 10);
    expect(reversed.ok).toBe(false);
    expect(reversed.ok === false && reversed.error).toContain('写反');

    const garbage = parsePageRanges('1, abc', 10);
    expect(garbage.ok === false && garbage.error).toContain('abc');

    const zero = parsePageRanges('0', 10);
    expect(zero.ok).toBe(false);
  });

  it('越界页码报错并提示总页数', () => {
    const over = parsePageRanges('11', 10);
    expect(over.ok).toBe(false);
    expect(over.ok === false && over.error).toContain('共 10 页');

    const rangeOver = parsePageRanges('9-11', 10);
    expect(rangeOver.ok).toBe(false);

    expect(parsePageRanges('1', 0).ok).toBe(false);
  });
});

describe('★ 页补集（删页 = 提取其余页）', () => {
  it('去掉指定页，其余升序返回', () => {
    expect(complementPages([2, 5], 6)).toEqual([1, 3, 4, 6]);
  });

  it('重复与乱序输入不影响结果', () => {
    expect(complementPages([5, 2, 2], 6)).toEqual([1, 3, 4, 6]);
  });

  it('全选与全不选是两个极端', () => {
    expect(complementPages([1, 2, 3], 3)).toEqual([]);
    expect(complementPages([], 3)).toEqual([1, 2, 3]);
  });
});

describe('★ 每 N 页一拆的分组', () => {
  it('整除与不整除都能分组（最后一份可能不满额）', () => {
    expect(chunkPages([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(chunkPages([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('每页一拆就是 size=1；份数不超过页数', () => {
    expect(chunkPages([1, 2, 3], 1)).toEqual([[1], [2], [3]]);
    expect(chunkPages([1, 2], 10)).toEqual([[1, 2]]);
  });

  it('非法份数直接抛错', () => {
    expect(() => chunkPages([1], 0)).toThrow();
    expect(() => chunkPages([1], 1.5)).toThrow();
    expect(() => chunkPages([1], -2)).toThrow();
  });
});

describe('★ 输出文件名', () => {
  it('锚定源文件名并补后缀', () => {
    expect(buildPdfOutputName('report.pdf', 'merged')).toBe('report-merged.pdf');
    expect(buildPdfOutputName('report.pdf', 'pages-1-3')).toBe('report-pages-1-3.pdf');
  });

  it('大写扩展名、无扩展名、目录段都处理', () => {
    expect(buildPdfOutputName('Report.PDF', 'merged')).toBe('Report-merged.pdf');
    expect(buildPdfOutputName('report', 'merged')).toBe('report-merged.pdf');
    expect(buildPdfOutputName('/tmp/a/report.pdf', 'merged')).toBe('report-merged.pdf');
    expect(buildPdfOutputName('a\\b\\report.pdf', 'merged')).toBe('report-merged.pdf');
  });

  it('非法字符净化；空后缀直接用原名', () => {
    expect(buildPdfOutputName('a<b>.pdf', 'merged')).toBe('a_b_-merged.pdf');
    expect(buildPdfOutputName('report.pdf', '')).toBe('report.pdf');
  });
});

describe('★ 图片页几何', () => {
  it('A4 常量与 pdf-lib 对齐', () => {
    expect(A4_PAGE_SIZE.width).toBeCloseTo(595.28);
    expect(A4_PAGE_SIZE.height).toBeCloseTo(841.89);
  });

  it('跟随图片尺寸：1px→1pt，超上限等比缩入', () => {
    expect(pdfPageSizeForImage(800, 600)).toEqual({ width: 800, height: 600 });

    const huge = pdfPageSizeForImage(20000, 10000);
    expect(huge.width).toBe(MAX_PAGE_SIDE_PT);
    expect(huge.height).toBe(MAX_PAGE_SIDE_PT / 2);
  });

  it('非法图片尺寸抛错', () => {
    expect(() => pdfPageSizeForImage(0, 100)).toThrow();
    expect(() => pdfPageSizeForImage(-5, 100)).toThrow();
    expect(() => pdfPageSizeForImage(Number.NaN, 100)).toThrow();
  });

  it('A4 contain 适配：横图按宽撑满并垂直居中', () => {
    // 4:3 横图放进 A4（内容区按 36pt 留白）
    const rect = fitImageIntoPage(400, 300, A4_PAGE_SIZE.width, A4_PAGE_SIZE.height, 36);
    const boxWidth = A4_PAGE_SIZE.width - 72;

    expect(rect.width).toBeCloseTo(boxWidth);
    expect(rect.height).toBeCloseTo(boxWidth * 0.75);
    expect(rect.x).toBeCloseTo(36);
    expect(rect.y).toBeCloseTo((A4_PAGE_SIZE.height - rect.height) / 2);
  });

  it('竖图按高撑满并水平居中', () => {
    const rect = fitImageIntoPage(300, 600, A4_PAGE_SIZE.width, A4_PAGE_SIZE.height, 36);
    const boxHeight = A4_PAGE_SIZE.height - 72;

    expect(rect.height).toBeCloseTo(boxHeight);
    expect(rect.width).toBeCloseTo(boxHeight / 2);
    expect(rect.y).toBeCloseTo(36);
    expect(rect.x).toBeCloseTo((A4_PAGE_SIZE.width - rect.width) / 2);
  });

  it('留白过大或图片尺寸非法抛错', () => {
    expect(() => fitImageIntoPage(100, 100, 100, 100, 60)).toThrow();
    expect(() => fitImageIntoPage(0, 100, 595, 842, 36)).toThrow();
    expect(() => fitImageIntoPage(100, 100, 595, 842, -1)).toThrow();
  });
});

describe('★ 文件名主干净化', () => {
  it('剥目录段、去扩展名、替换非法字符', () => {
    expect(pdfNameStem('report.pdf')).toBe('report');
    expect(pdfNameStem('/tmp/a/report.PDF')).toBe('report');
    expect(pdfNameStem('a\\b\\report.pdf')).toBe('report');
    expect(pdfNameStem('a<b>.pdf')).toBe('a_b_');
  });

  it('剥完为空时回退为「未命名」', () => {
    expect(pdfNameStem('.pdf')).toBe('未命名');
    expect(pdfNameStem('')).toBe('未命名');
  });
});

describe('★ 单页导出图片名', () => {
  it('页码编进文件名，扩展名归一', () => {
    expect(buildPageImageName('report.pdf', 3, 'png')).toBe('report-page-3.png');
    expect(buildPageImageName('report.pdf', 12, '.JPG')).toBe('report-page-12.jpg');
    expect(buildPageImageName('report.pdf', 1, '')).toBe('report-page-1.png');
  });

  it('非法页码抛错', () => {
    expect(() => buildPageImageName('report.pdf', 0, 'png')).toThrow();
    expect(() => buildPageImageName('report.pdf', 1.5, 'png')).toThrow();
  });
});

describe('★ DPI → 渲染倍率', () => {
  it('72 DPI 是 1:1，更高 DPI 线性放大', () => {
    expect(scaleForDpi(72)).toBe(1);
    expect(scaleForDpi(150)).toBeCloseTo(150 / 72);
    expect(scaleForDpi(300)).toBeCloseTo(300 / 72);
  });

  it('非法 DPI 抛错', () => {
    expect(() => scaleForDpi(0)).toThrow();
    expect(() => scaleForDpi(-72)).toThrow();
    expect(() => scaleForDpi(Number.NaN)).toThrow();
  });
});
