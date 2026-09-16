import { describe, expect, it } from 'vitest';
import {
  allowedExtensions,
  buildContentDisposition,
  categoryOf,
  extensionOf,
  isExtensionAllowed,
  isInlineAllowed,
  sanitizeFileName,
  sniffKind,
  validateUpload,
} from '../src';

/* ==================== 构造测试字节 ==================== */

/**
 * 把数字数组转成 Uint8Array。
 *
 * @param bytes 字节
 * @returns 字节数组
 */
const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

/**
 * 把字符串转成 UTF-8 字节。
 *
 * @param text 文本
 * @returns 字节数组
 */
const text = (value: string): Uint8Array => new TextEncoder().encode(value);

/** 真实 PNG 文件头 */
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d);
/** 真实 JPEG 文件头 */
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46);
/** 真实 GIF 文件头 */
const GIF = text('GIF89a');
/** 真实 WebP 文件头 */
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50);
/** ZIP 文件头 */
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00);
/** PDF 文件头 */
const PDF = text('%PDF-1.7');
/** Windows PE 可执行文件头 */
const EXE = bytes(0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00);
/** Linux ELF 可执行文件头 */
const ELF = bytes(0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01);
/** Mach-O 可执行文件头 */
const MACHO = bytes(0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00);

describe('extensionOf · 取扩展名', () => {
  it('取普通扩展名并转小写', () => {
    expect(extensionOf('photo.PNG')).toBe('png');
    expect(extensionOf('archive.tar.gz')).toBe('gz');
  });

  it('目录部分不参与判断（防路径穿越的第一层）', () => {
    expect(extensionOf('../../etc/passwd')).toBe('');
    expect(extensionOf('..\\..\\windows\\evil.png')).toBe('png');
    expect(extensionOf('/etc/cron.d/evil.sh')).toBe('sh');
  });

  it('无扩展名 / 隐藏文件 / 结尾带点都返回空串', () => {
    expect(extensionOf('README')).toBe('');
    expect(extensionOf('.gitignore')).toBe('');
    expect(extensionOf('trailing.')).toBe('');
  });

  it('拒绝畸形扩展名', () => {
    expect(extensionOf('a.p ng')).toBe('');
    expect(extensionOf('a.p/ng')).toBe('');
    expect(extensionOf(`a.${'x'.repeat(20)}`)).toBe('');
  });

  it('接受 7z 这类以数字开头的扩展名', () => {
    expect(extensionOf('backup.7z')).toBe('7z');
  });
});

describe('白名单 · 扩展名与分类', () => {
  it('允许规范列出的图片类型', () => {
    for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg']) {
      expect(isExtensionAllowed(ext)).toBe(true);
      expect(categoryOf(ext)).toBe('image');
    }
  });

  it('不收规范外的图片格式（少一种格式少一份解析风险）', () => {
    for (const ext of ['bmp', 'avif', 'ico', 'tiff']) {
      expect(isExtensionAllowed(ext)).toBe(false);
    }
  });

  it('拒绝可执行文件扩展名', () => {
    for (const ext of [
      'exe',
      'dll',
      'so',
      'dylib',
      'msi',
      'com',
      'bat',
      'cmd',
      'jar',
      'apk',
      'app',
    ]) {
      expect(isExtensionAllowed(ext)).toBe(false);
    }
  });

  it('四类都非空', () => {
    const categories = new Set(allowedExtensions().map((ext) => categoryOf(ext)));
    expect(categories).toEqual(new Set(['image', 'document', 'archive', 'text']));
  });
});

describe('sniffKind · 文件头嗅探', () => {
  it('识别图片', () => {
    expect(sniffKind(PNG)).toBe('png');
    expect(sniffKind(JPEG)).toBe('jpeg');
    expect(sniffKind(GIF)).toBe('gif');
    expect(sniffKind(WEBP)).toBe('webp');
  });

  it('识别 PDF 与压缩包', () => {
    expect(sniffKind(PDF)).toBe('pdf');
    expect(sniffKind(ZIP)).toBe('zip');
    expect(sniffKind(bytes(0x1f, 0x8b, 0x08))).toBe('gzip');
    expect(sniffKind(bytes(0x52, 0x61, 0x72, 0x21))).toBe('rar');
    expect(sniffKind(bytes(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c))).toBe('7z');
  });

  it('识别 SVG（靠内容而不是扩展名）', () => {
    expect(sniffKind(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('svg');
    expect(sniffKind(text('<?xml version="1.0"?>\n<svg></svg>'))).toBe('svg');
  });

  it('识别二进制可执行文件', () => {
    expect(sniffKind(EXE)).toBe('executable');
    expect(sniffKind(ELF)).toBe('executable');
    expect(sniffKind(MACHO)).toBe('executable');
  });

  it('识别纯文本', () => {
    expect(sniffKind(text('# 标题\n正文'))).toBe('text');
    expect(sniffKind(text('#!/bin/sh\necho hi'))).toBe('text');
  });

  it('无法识别的二进制返回 unknown', () => {
    expect(sniffKind(bytes(0x00, 0x01, 0x02, 0x03, 0xff, 0xfe))).toBe('unknown');
    expect(sniffKind(new Uint8Array(0))).toBe('unknown');
  });
});

describe('validateUpload · 上传校验', () => {
  it('★ 真实 PNG 正常通过', () => {
    const result = validateUpload('photo.png', PNG);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.ext).toBe('png');
      expect(result.category).toBe('image');
    }
  });

  it('★ .exe 改名成 .png 仍被拒绝（验收清单第 5 项）', () => {
    const result = validateUpload('malware.png', EXE);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      // 必须报「可执行文件」，而不是含糊的「类型不匹配」——
      // 后者会让人以为是扩展名写错了，跑去改个名字再试
      expect(result.reason).toBe('executable');
      expect(result.message).toContain('可执行文件');
    }
  });

  it('★ ELF 改名成 .jpg 同样被拒绝', () => {
    const result = validateUpload('photo.jpg', ELF);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('executable');
  });

  it('★ 扩展名不在白名单直接拒绝', () => {
    for (const name of ['a.exe', 'a.dll', 'a.bat', 'a.bmp', 'noext']) {
      const result = validateUpload(name, PNG);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('extension');
    }
  });

  it('★ 内容与扩展名不符时拒绝', () => {
    const zipAsPng = validateUpload('fake.png', ZIP);
    expect(zipAsPng.ok).toBe(false);
    if (!zipAsPng.ok) expect(zipAsPng.reason).toBe('mismatch');

    const pngAsPdf = validateUpload('fake.pdf', PNG);
    expect(pngAsPdf.ok).toBe(false);

    const gifAsJpg = validateUpload('fake.jpg', GIF);
    expect(gifAsJpg.ok).toBe(false);
  });

  it('Office / epub 是 zip 容器，应当通过', () => {
    for (const name of ['report.docx', 'sheet.xlsx', 'deck.pptx', 'book.epub']) {
      expect(validateUpload(name, ZIP).ok).toBe(true);
    }
  });

  it('文本类扩展名要求内容确实是文本', () => {
    expect(validateUpload('notes.md', text('# 标题')).ok).toBe(true);
    expect(validateUpload('data.csv', text('a,b\n1,2')).ok).toBe(true);
    expect(validateUpload('app.ts', text('export const a = 1;')).ok).toBe(true);
    // 塞二进制进去要拦下
    expect(validateUpload('notes.md', ZIP).ok).toBe(false);
    expect(validateUpload('notes.md', bytes(0x00, 0x01, 0x02)).ok).toBe(false);
  });

  it('文本脚本不被误判为可执行文件', () => {
    // .sh/.py 在白名单里，shebang 不该让它们被自己的规则拒掉
    expect(validateUpload('deploy.sh', text('#!/bin/sh\nset -e')).ok).toBe(true);
    expect(validateUpload('main.py', text('print("hi")')).ok).toBe(true);
  });

  it('SVG 靠内容识别：改名成 .png 的 SVG 会被判为类型不符', () => {
    const result = validateUpload('icon.png', text('<svg></svg>'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('mismatch');
  });

  it('压缩包按各自 magic 区分', () => {
    expect(validateUpload('a.zip', ZIP).ok).toBe(true);
    expect(validateUpload('a.gz', bytes(0x1f, 0x8b, 0x08)).ok).toBe(true);
    expect(validateUpload('a.rar', bytes(0x52, 0x61, 0x72, 0x21)).ok).toBe(true);
    expect(validateUpload('a.7z', bytes(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)).ok).toBe(true);
    // 交叉冒充要拦下
    expect(validateUpload('a.zip', bytes(0x1f, 0x8b, 0x08)).ok).toBe(false);
    expect(validateUpload('a.gz', ZIP).ok).toBe(false);
  });
});

describe('sanitizeFileName · 文件名净化', () => {
  it('剥掉目录部分', () => {
    expect(sanitizeFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFileName('..\\..\\windows\\evil.png')).toBe('evil.png');
    expect(sanitizeFileName('/var/log/app.log')).toBe('app.log');
  });

  it('去掉控制字符与 NUL', () => {
    expect(sanitizeFileName('a\u0000b.png')).toBe('ab.png');
    expect(sanitizeFileName('a\r\nb.png')).toBe('ab.png');
  });

  it('替换文件系统非法字符', () => {
    expect(sanitizeFileName('a<b>c:d"e|f?g*h.png')).toBe('a_b_c_d_e_f_g_h.png');
  });

  it('去掉开头的点（隐藏文件与 . / ..）', () => {
    expect(sanitizeFileName('..')).toBe('未命名文件');
    expect(sanitizeFileName('.hidden')).toBe('hidden');
  });

  it('空名与纯空白给出兜底名', () => {
    expect(sanitizeFileName('')).toBe('未命名文件');
    expect(sanitizeFileName('   ')).toBe('未命名文件');
  });

  it('超长名截断（文件系统单段名有上限）', () => {
    const long = `${'あ'.repeat(300)}.png`;
    expect(sanitizeFileName(long).length).toBe(200);
  });
});

describe('buildContentDisposition · 响应头安全', () => {
  it('普通文件名给出 ASCII 与 RFC 5987 两种形式', () => {
    expect(buildContentDisposition('report.pdf', 'attachment')).toBe(
      `attachment; filename="report.pdf"; filename*=UTF-8''report.pdf`,
    );
  });

  it('★ 换行被剥掉（防响应头注入）', () => {
    const header = buildContentDisposition('evil\r\nX-Injected: 1\r\n\r\n.png', 'attachment');

    // 真正的安全性质：结果必须是**单行**，否则 Node 会拒绝写入、
    // 或被中间层当成两个头部处理
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.split('\n')).toHaveLength(1);
    // 注入的文本可以留在文件名里（无害），但不能形成独立头部
    expect(header.match(/attachment;/g)).toHaveLength(1);
  });

  it('★ 中文名走 RFC 5987，ASCII 兜底为下划线', () => {
    const header = buildContentDisposition('设计稿.png', 'attachment');
    expect(header).toContain(`filename*=UTF-8''${encodeURIComponent('设计稿.png')}`);
    // 「设计稿」三个字 → 三个下划线；老客户端只认这个兜底
    expect(header).toContain('filename="___.png"');
  });

  it('文件名里的引号在净化阶段就被替换，不会破坏头部结构', () => {
    const header = buildContentDisposition('a"b.png', 'attachment');
    // 名字里的引号被换成下划线，因此引号只作为两个参数的定界符出现（2 个）
    expect(header).toBe(`attachment; filename="a_b.png"; filename*=UTF-8''a_b.png`);
  });

  it('反斜杠与路径分隔符不会进入头部', () => {
    const header = buildContentDisposition('..\\..\\evil.png', 'attachment');
    expect(header).not.toContain('\\');
    expect(header).toContain('evil.png');
  });
});

describe('isInlineAllowed · 内联渲染白名单', () => {
  it('图片与 PDF 允许内联（预览需要）', () => {
    for (const ext of ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf']) {
      expect(isInlineAllowed(ext)).toBe(true);
    }
  });

  it('★ SVG 禁止内联：它是 XML，可以内嵌脚本，内联等于在我们源上执行', () => {
    expect(isInlineAllowed('svg')).toBe(false);
  });

  it('文本与压缩包一律下载', () => {
    for (const ext of ['html', 'js', 'zip', 'docx']) {
      expect(isInlineAllowed(ext)).toBe(false);
    }
  });
});
