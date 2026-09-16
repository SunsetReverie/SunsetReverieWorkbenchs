import { describe, expect, it } from 'vitest';
import {
  buildNoteDocument,
  buildNoteFileName,
  decodeMarkdown,
  deriveNoteTitle,
  firstMarkdownHeading,
  isEmptyDocument,
  quoteFrontmatterValue,
  splitFrontmatter,
} from '../src';

/**
 * 笔记 `.md` 导入 / 导出。
 *
 * 重点是三类「文件是好的、导入后却不对」的问题：
 * 编码、frontmatter 的边界、以及代码块里的 `#`。
 */

/**
 * 把字符串编成 UTF-8 字节。
 *
 * @param text 文本
 * @returns 字节
 */
function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe('编码', () => {
  it('剥掉 UTF-8 BOM', () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('# 标题')]);
    const result = decodeMarkdown(withBom);

    expect(result.hadBom).toBe(true);
    expect(result.text).toBe('# 标题');
    expect(result.valid).toBe(true);
  });

  it('没有 BOM 时原样解出', () => {
    const result = decodeMarkdown(utf8('正文'));

    expect(result.hadBom).toBe(false);
    expect(result.text).toBe('正文');
  });

  it('★ 非 UTF-8 被识别出来（GBK 文件不该静默存成乱码）', () => {
    // GBK 的「中文」是 D6 D0 CE C4，不是合法 UTF-8 序列
    const gbk = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]);
    const result = decodeMarkdown(gbk);

    expect(result.valid).toBe(false);
  });

  it('★ 正文里本来就含替换字符时不误判（这正是不能用 U+FFFD 启发式的原因）', () => {
    // 合法 UTF-8 编码的 U+FFFD：宽松解码 + 查替换字符会把它判成「编码不对」
    const result = decodeMarkdown(utf8('这里有个替换字符 \uFFFD 但它合法'));

    expect(result.valid).toBe(true);
    expect(result.text).toContain('\uFFFD');
  });

  it('空文件是合法 UTF-8', () => {
    expect(decodeMarkdown(new Uint8Array([])).valid).toBe(true);
  });
});

describe('frontmatter', () => {
  it('剥离 frontmatter 并读出标题', () => {
    const content = '---\ntitle: "周报"\ncreated: 2026-09-16\n---\n\n# 正文';
    const result = splitFrontmatter(content);

    expect(result.title).toBe('周报');
    expect(result.body.trim()).toBe('# 正文');
  });

  it('★ 只有开头的 `---` 而没有结束分隔符时，不当成 frontmatter', () => {
    /*
     * 这是一条容易被写错的边界：`---` 在 Markdown 里也是水平分割线。
     * 一篇以 `---` 开头、文末没有另一个 `---` 的笔记，
     * 若被当成「未闭合的 frontmatter」吃掉，导入后就变成一篇**空笔记**，
     * 而文件本身完全正常。
     */
    const content = '---\n\n这是一条分割线后面的正文\n\n还有更多内容';
    const result = splitFrontmatter(content);

    expect(result.title).toBeNull();
    expect(result.body).toBe(content);
  });

  it('没有 frontmatter 时正文原样返回', () => {
    const result = splitFrontmatter('# 标题\n\n正文');

    expect(result.title).toBeNull();
    expect(result.body).toBe('# 标题\n\n正文');
  });

  it('★ 标题里的冒号不会截断值（导出的引号必须被正确还原）', () => {
    const content = `---\ntitle: ${quoteFrontmatterValue('会议: 排期')}\n---\n\n正文`;
    const result = splitFrontmatter(content);

    expect(result.title).toBe('会议: 排期');
  });

  it('标题里的引号与反斜杠能往返', () => {
    const tricky = '他说"好"\\然后走了';
    const content = `---\ntitle: ${quoteFrontmatterValue(tricky)}\n---\n\n正文`;

    expect(splitFrontmatter(content).title).toBe(tricky);
  });

  it('未加引号的标题也能读出来（别的编辑器导出的文件）', () => {
    expect(splitFrontmatter('---\ntitle: 简单标题\n---\n\n正文').title).toBe('简单标题');
  });

  it('title 为空时返回 null（不返回空字符串）', () => {
    expect(splitFrontmatter('---\ntitle: ""\n---\n\n正文').title).toBeNull();
  });

  it('BOM 不会让 frontmatter 识别失败', () => {
    const content = '\uFEFF---\ntitle: "带 BOM"\n---\n\n正文';

    expect(splitFrontmatter(content).title).toBe('带 BOM');
  });
});

describe('正文标题识别', () => {
  it('取第一个 ATX 标题', () => {
    expect(firstMarkdownHeading('前言\n\n## 小节\n\n# 一级')).toBe('小节');
  });

  it('★ 代码块里的 `#` 不算标题', () => {
    /*
     * ` ```sh\n# 安装依赖\n``` ` 里那一行是注释。
     * 不跳过的话，一张操作记录会被命名为「安装依赖」——
     * 而那是正文里的一句注释。
     */
    const body = '```sh\n# 安装依赖\nnpm i\n```\n\n# 真正的标题';

    expect(firstMarkdownHeading(body)).toBe('真正的标题');
  });

  it('波浪号围栏同样跳过', () => {
    expect(firstMarkdownHeading('~~~\n# 注释\n~~~\n\n# 真标题')).toBe('真标题');
  });

  it('围栏闭合后恢复正常识别', () => {
    const body = '# 一\n\n```\n# 注释\n```\n\n# 二';

    expect(firstMarkdownHeading(body)).toBe('一');
  });

  it('行尾的闭合 # 被去掉', () => {
    expect(firstMarkdownHeading('## 标题 ##')).toBe('标题');
  });

  it('没有标题时返回 null', () => {
    expect(firstMarkdownHeading('只有正文\n没有标题')).toBeNull();
  });

  it('`#` 后面没有空格的不算标题（那是标签或井号）', () => {
    expect(firstMarkdownHeading('#不是标题')).toBeNull();
  });

  it('六个以上的 # 不算标题', () => {
    expect(firstMarkdownHeading('####### 太多井号')).toBeNull();
  });
});

describe('标题推断的优先级', () => {
  it('frontmatter 优先于正文标题', () => {
    const content = '---\ntitle: "来自元数据"\n---\n\n# 来自正文';

    expect(deriveNoteTitle('文件名.md', content)).toBe('来自元数据');
  });

  it('没有 frontmatter 时用正文标题', () => {
    expect(deriveNoteTitle('未命名.md', '# 正文标题\n\n内容')).toBe('正文标题');
  });

  it('都没有时用文件名（去掉扩展名）', () => {
    expect(deriveNoteTitle('我的笔记.md', '只有正文')).toBe('我的笔记');
  });

  it('★ 文件名有多个点时只去掉最后一段扩展名', () => {
    expect(deriveNoteTitle('我的笔记.v2.md', '只有正文')).toBe('我的笔记.v2');
  });

  it('markdown / txt 扩展名同样去掉', () => {
    expect(deriveNoteTitle('记录.markdown', '正文')).toBe('记录');
    expect(deriveNoteTitle('记录.txt', '正文')).toBe('记录');
  });

  it('文件名带路径时只取最后一段', () => {
    expect(deriveNoteTitle('../../etc/passwd.md', '正文')).toBe('passwd');
  });

  it('全都拿不到时给一个兜底标题', () => {
    expect(deriveNoteTitle('.md', '正文')).toBe('未命名笔记');
  });

  it('超长标题被截断到 200 字符', () => {
    const long = 'a'.repeat(300);

    expect(deriveNoteTitle('x.md', `# ${long}`)).toHaveLength(200);
  });
});

describe('导出文件名', () => {
  it('补上 .md', () => {
    expect(buildNoteFileName('周报')).toBe('周报.md');
  });

  it('★ 标题里已经写了扩展名时不重复补', () => {
    expect(buildNoteFileName('周报.md')).toBe('周报.md');
    expect(buildNoteFileName('周报.MD')).toBe('周报.MD');
  });

  it('★ 目录穿越被去掉', () => {
    expect(buildNoteFileName('../../etc/passwd')).toBe('passwd.md');
  });

  it('非法字符被替换成下划线', () => {
    expect(buildNoteFileName('a/b:c*d?e')).toBe('b_c_d_e.md');
  });

  it('★ 控制字符（含换行）被去掉 —— 它会制造响应头注入', () => {
    const fileName = buildNoteFileName('标题\r\nX-Injected: 1');

    expect(fileName).not.toContain('\r');
    expect(fileName).not.toContain('\n');
  });

  it('空标题有兜底名', () => {
    expect(buildNoteFileName('')).toBe('未命名笔记.md');
  });
});

describe('★ 往返（导出 → 导入）', () => {
  it('标题与正文都能还原', () => {
    const note = {
      title: '我的笔记',
      createdAt: new Date(2026, 8, 16, 10, 0).getTime(),
      updatedAt: new Date(2026, 8, 16, 12, 0).getTime(),
      contentMd: '# 正文小标题\n\n内容一段\n\n- 列表项',
    };

    const exported = buildNoteDocument(note);
    const parsed = splitFrontmatter(exported);

    expect(parsed.title).toBe('我的笔记');
    expect(parsed.body.trim()).toBe(note.contentMd);
    // 标题与正文都能推断回来
    expect(deriveNoteTitle('任意.md', exported)).toBe('我的笔记');
  });

  it('★ 往返两次不会让正文里多出 frontmatter', () => {
    const note = {
      title: '带冒号: 的标题',
      createdAt: 1,
      updatedAt: 2,
      contentMd: '正文',
    };

    const once = buildNoteDocument(note);
    const twice = buildNoteDocument({
      ...note,
      contentMd: splitFrontmatter(once).body,
    });

    expect(splitFrontmatter(twice).body.trim()).toBe('正文');
    // 两次导出应当完全一致
    expect(twice).toBe(once);
  });

  it('标题里的冒号在往返后不变', () => {
    const exported = buildNoteDocument({
      title: '会议: 排期',
      createdAt: 1,
      updatedAt: 2,
      contentMd: '正文',
    });

    expect(splitFrontmatter(exported).title).toBe('会议: 排期');
  });
});

describe('空文档判定', () => {
  it('空文件算空', () => {
    expect(isEmptyDocument('')).toBe(true);
    expect(isEmptyDocument('   \n\n  ')).toBe(true);
  });

  it('★ 只有 frontmatter 也算空（否则批量导入会塞进一堆空笔记）', () => {
    expect(isEmptyDocument('---\ntitle: "只有元数据"\n---\n')).toBe(true);
  });

  it('有正文就不算空', () => {
    expect(isEmptyDocument('---\ntitle: "x"\n---\n\n正文')).toBe(false);
  });
});
