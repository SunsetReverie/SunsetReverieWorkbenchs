import { API_PREFIX, type Note, type NoteDetail, type NoteImportResult } from '@workbench/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, dataOf, request, type TestContext } from '../test/harness';

/**
 * 笔记 `.md` 导入 / 导出的集成测试。
 *
 * 重点是三件「文件是好的、导入后却不对」的事：
 * **编码**（非 UTF-8 不能被静默存成乱码）、**按文件的错误收集**
 * （一个坏文件不该让整批失败）、以及**响应头注入**（标题是用户可控的）。
 */

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/** multipart 的分隔串 */
const BOUNDARY = '----workbench-test-boundary';

/**
 * 构造 multipart/form-data 请求体。
 *
 * 手写而不是用库：测试要精确控制**每个字节**（编码用例本身就是非法 UTF-8），
 * 用封装好的构造器反而更难表达「这个文件的字节就是脏的」。
 *
 * @param files 文件列表
 * @returns 请求体与请求头
 */
function multipart(files: Array<{ name: string; bytes: Uint8Array }>): {
  payload: Buffer;
  headers: Record<string, string>;
} {
  const chunks: Buffer[] = [];

  for (const file of files) {
    chunks.push(
      Buffer.from(
        `--${BOUNDARY}\r\n` +
          `Content-Disposition: form-data; name="files"; filename="${file.name}"\r\n` +
          'Content-Type: text/markdown\r\n\r\n',
      ),
      Buffer.from(file.bytes),
      Buffer.from('\r\n'),
    );
  }

  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));

  return {
    payload: Buffer.concat(chunks),
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  };
}

/**
 * 发一个导入请求。
 *
 * @param files 文件列表
 * @param folderId 目标文件夹
 * @returns inject 结果
 */
async function importFiles(
  files: Array<{ name: string; bytes: Uint8Array }>,
  folderId?: string,
): Promise<Awaited<ReturnType<TestContext['app']['inject']>>> {
  const { payload, headers } = multipart(files);

  return ctx.app.inject({
    method: 'POST',
    url: `${API_PREFIX}/notes/import${folderId ? `?folderId=${folderId}` : ''}`,
    payload,
    headers: { ...headers, cookie: ctx.cookie },
  });
}

/**
 * 编码成 UTF-8 字节。
 *
 * @param text 文本
 * @returns 字节
 */
function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/**
 * 当前笔记总数。
 *
 * @returns 总数
 */
async function noteCount(): Promise<number> {
  const page = dataOf<{ total: number }>(await request(ctx, { method: 'GET', url: '/notes' }));

  return page.total;
}

describe('★ 笔记导入 / 导出', () => {
  it('两个端点未登录一律 401', async () => {
    const exportResponse = await request(ctx, {
      method: 'GET',
      url: '/notes/some-id/export',
      anonymous: true,
    });
    expect(exportResponse.statusCode).toBe(401);

    // 导入是 multipart，未登录时不该走到解析
    const { payload, headers } = multipart([{ name: 'a.md', bytes: utf8('# a') }]);
    const importResponse = await ctx.app.inject({
      method: 'POST',
      url: `${API_PREFIX}/notes/import`,
      payload,
      headers,
    });
    expect(importResponse.statusCode).toBe(401);
  });

  it('导入单个 .md：标题取自正文标题，正文不含 frontmatter', async () => {
    const result = dataOf<NoteImportResult>(
      await importFiles([
        {
          name: '未命名.md',
          bytes: utf8('---\ntitle: "来自元数据"\n---\n\n# 正文里的标题\n\n内容一段'),
        },
      ]),
    );

    expect(result.imported).toHaveLength(1);
    // frontmatter 的标题优先
    expect(result.imported[0]?.title).toBe('来自元数据');

    const detail = dataOf<NoteDetail>(
      await request(ctx, { method: 'GET', url: `/notes/${result.imported[0]?.id}` }),
    );
    // 正文里不应残留 frontmatter
    expect(detail.contentMd).not.toContain('---');
    expect(detail.contentMd).toContain('# 正文里的标题');
  });

  it('没有 frontmatter 时用正文标题，再退到文件名', async () => {
    const fromHeading = dataOf<NoteImportResult>(
      await importFiles([{ name: 'a.md', bytes: utf8('# 来自正文\n\n内容') }]),
    );
    expect(fromHeading.imported[0]?.title).toBe('来自正文');

    const fromFileName = dataOf<NoteImportResult>(
      await importFiles([{ name: '我的笔记.md', bytes: utf8('只有正文，没有标题行') }]),
    );
    expect(fromFileName.imported[0]?.title).toBe('我的笔记');
  });

  it('★ 批量导入按文件收集结果：好的 / 空的 / 编码坏的各归其位', async () => {
    const before = await noteCount();

    const result = dataOf<NoteImportResult>(
      await importFiles([
        { name: 'good.md', bytes: utf8('# 一篇好笔记\n\n正文') },
        // 空文件：文件是好的，只是没内容
        { name: 'empty.md', bytes: utf8('   \n\n') },
        // GBK 的「中文」：不是合法 UTF-8
        { name: 'gbk.md', bytes: new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]) },
      ]),
    );

    expect(result.imported).toHaveLength(1);
    expect(result.skipped).toHaveLength(1);
    expect(result.errors).toHaveLength(1);

    // skipped 与 errors 是两件不同的事：一个是中性信息，一个是警告
    expect(result.skipped[0]?.name).toBe('empty.md');
    expect(result.errors[0]?.name).toBe('gbk.md');
    expect(result.errors[0]?.reason).toContain('UTF-8');

    // ★ 只有 1 篇被写进库（坏文件没有留下任何东西）
    expect(await noteCount()).toBe(before + 1);
  });

  it('★ 非 UTF-8 的文件不写入（不能静默存成乱码）', async () => {
    const before = await noteCount();

    const result = dataOf<NoteImportResult>(
      await importFiles([{ name: 'gbk.md', bytes: new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]) }]),
    );

    expect(result.imported).toHaveLength(0);
    expect(result.errors).toHaveLength(1);
    expect(await noteCount()).toBe(before);
  });

  it('★ 一个坏文件不影响后面的文件（流的排空）', async () => {
    /*
     * multipart 是**按序推进**的异步迭代器：每个 part 都必须被消费掉，
     * 否则后面的 part 根本读不到。失败路径上不排空流的话，
     * 症状是「一个文件失败 → 后面全部丢失」，而报错只指向第一个文件。
     */
    const result = dataOf<NoteImportResult>(
      await importFiles([
        { name: 'bad.md', bytes: new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]) },
        { name: 'after-bad.md', bytes: utf8('# 坏文件之后的笔记\n\n正文') },
      ]),
    );

    expect(result.errors).toHaveLength(1);
    // ★ 关键断言：坏文件**之后**的文件照常导入
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0]?.title).toBe('坏文件之后的笔记');
  });

  it('目标文件夹不存在时报 404（而不是等到写入才抛数据库错误）', async () => {
    const response = await importFiles(
      [{ name: 'a.md', bytes: utf8('# x\n\n内容') }],
      '不存在的文件夹',
    );

    expect(response.statusCode).toBe(404);
  });

  it('带 BOM 的文件能正常导入且正文不含 BOM', async () => {
    const result = dataOf<NoteImportResult>(
      await importFiles([
        { name: 'bom.md', bytes: new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('# 带 BOM\n\n内容')]) },
      ]),
    );

    expect(result.imported[0]?.title).toBe('带 BOM');

    const detail = dataOf<NoteDetail>(
      await request(ctx, { method: 'GET', url: `/notes/${result.imported[0]?.id}` }),
    );
    expect(detail.contentMd.startsWith('\uFEFF')).toBe(false);
  });
});

describe('★ 导出与往返', () => {
  it('★ 导出 → 导入得到同一篇笔记', async () => {
    const created = dataOf<Note>(
      await request(ctx, {
        method: 'POST',
        url: '/notes',
        payload: { title: '往返用例', contentMd: '# 小标题\n\n正文一段\n\n- 列表项' },
      }),
    );

    const exported = await request(ctx, {
      method: 'GET',
      url: `/notes/${created.id}/export`,
    });

    expect(exported.statusCode).toBe(200);
    expect(String(exported.headers['content-type'])).toContain('text/markdown');

    const reimported = dataOf<NoteImportResult>(
      await importFiles([
        { name: 'roundtrip.md', bytes: new Uint8Array(Buffer.from(exported.body, 'utf-8')) },
      ]),
    );

    expect(reimported.imported[0]?.title).toBe('往返用例');

    const detail = dataOf<NoteDetail>(
      await request(ctx, { method: 'GET', url: `/notes/${reimported.imported[0]?.id}` }),
    );
    // ★ 正文逐字节相同（导出不含 H1，导入剥掉 frontmatter）
    expect(detail.contentMd).toBe('# 小标题\n\n正文一段\n\n- 列表项');
  });

  it('★ Content-Disposition 含中文文件名，且不含 CR/LF（响应头注入）', async () => {
    /*
     * 标题是用户可控的。若把它直接拼进响应头，一个含 `\r\n` 的标题
     * 就能伪造额外的响应头甚至响应体 —— 这是**响应头注入**。
     * 因此这里用带换行与中文的标题把防护钉住。
     */
    const created = dataOf<Note>(
      await request(ctx, {
        method: 'POST',
        url: '/notes',
        payload: { title: '会议: 排期\r\nX-Injected: 1', contentMd: '正文' },
      }),
    );

    const exported = await request(ctx, {
      method: 'GET',
      url: `/notes/${created.id}/export`,
    });

    const disposition = String(exported.headers['content-disposition']);

    expect(disposition).toContain('attachment');
    expect(disposition).toContain("filename*=UTF-8''");
    // ★ 头里不得出现 CR/LF —— 这是注入的**唯一**载体
    expect(disposition).not.toMatch(/[\r\n]/);
    // ★ 因此也没有真的多出一个头
    expect(exported.headers['x-injected']).toBeUndefined();
    /*
     * 注意：净化后的文件名里**仍然能看到** `X-Injected` 这几个字
     * （CR/LF 被剥掉后它变成了文件名的一部分，如 `___ __X-Injected_ 1.md`）。
     * 那是无害的 —— 它在引号里、在同一个头值内。
     *
     * 我第一版断言写的是 `not.toContain('X-Injected')`，它失败了。
     * 那条断言把「这段文字出现在文件名里」和「多出了一个头」混为一谈，
     * 前者不可能也不该被禁止（用户完全可以把笔记叫这个名字）。
     * 真正的性质只有上面两条。
     */
  });

  it('导出不存在的笔记返回 404', async () => {
    const response = await request(ctx, { method: 'GET', url: '/notes/nope/export' });

    expect(response.statusCode).toBe(404);
  });

  it('导出的正文里不含标题的 H1（否则每往返一次多一行标题）', async () => {
    const created = dataOf<Note>(
      await request(ctx, {
        method: 'POST',
        url: '/notes',
        payload: { title: '标题不该重复', contentMd: '正文' },
      }),
    );

    const exported = await request(ctx, {
      method: 'GET',
      url: `/notes/${created.id}/export`,
    });

    expect(exported.body).toContain('title: "标题不该重复"');
    expect(exported.body).not.toContain('# 标题不该重复');
  });
});
