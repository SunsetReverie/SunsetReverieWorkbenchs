import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeUrl } from '@workbench/core';
import * as bookmarkRepo from '../repositories/bookmark.repo';
import * as bookmarkService from './bookmark.service';

/**
 * 收藏批量导入 / 导出。
 *
 * 盯四件事：
 * 1. **批量语义**：单条失败（重复 / 无效）只计数跳过，绝不让整批失败；
 * 2. **去重一致**：已软删的记录也占着唯一键，与单条创建同规则算重复；
 * 3. **文件夹归类**：同名文件夹（忽略大小写）只建一次分类；
 * 4. **导出格式**：Netscape 书签 HTML 是浏览器通用格式，转义与
 *    「未分类放顶层」这两处最容易出错。
 *
 * ⚠️ `DATA_DIR` 必须在这一文件**首次调用 `getEnv()` 之前**设好：
 * `getEnv()` 会缓存结果。因此这里在设完环境变量之后才动态加载被测模块，
 * 避免测试误伤真实数据目录。
 */

const sandbox = mkdtempSync(join(tmpdir(), 'wb-bookmark-import-'));

/** 沙箱里的数据目录 */
const DATA_DIR = join(sandbox, 'data');

process.env.DATA_DIR = DATA_DIR;

const now = Date.now();

/**
 * 造一条收藏记录。
 *
 * @param id 收藏 id
 * @param url 地址（测试内先规范化，保证 urlKey 与生产一致）
 * @param options 覆盖项（标题 / 分类 / 软删标记）
 */
function makeBookmark(
  id: string,
  url: string,
  options: { title?: string; categoryId?: string | null; deletedAt?: number | null } = {},
): void {
  const parsed = normalizeUrl(url);
  if (!parsed.ok) throw new Error(`测试数据地址非法: ${url}`);

  bookmarkRepo.insert({
    id,
    url: parsed.value.url,
    urlKey: parsed.value.urlKey,
    domain: parsed.value.domain,
    title: options.title ?? id,
    description: '',
    faviconUrl: null,
    categoryId: options.categoryId ?? null,
    isStarred: false,
    metaStatus: 'none',
    createdAt: now,
    updatedAt: now,
    deletedAt: options.deletedAt ?? null,
  });
}

/**
 * 造一个分类。
 *
 * @param id 分类 id
 * @param name 分类名
 */
function makeCategory(id: string, name: string): void {
  bookmarkRepo.insertCategory({ id, name, sortOrder: 0, createdAt: now });
}

beforeAll(async () => {
  const { openDatabase } = await import('../db/client');
  const { migrate } = await import('../db/migrate');
  const { fileURLToPath } = await import('node:url');
  const { dirname: dirOf, join: joinPath } = await import('node:path');

  // 打开后**保持连接**：repo/service 都走共享连接 getDb()
  const db = openDatabase(DATA_DIR);
  migrate(db, joinPath(dirOf(fileURLToPath(import.meta.url)), '../../migrations'));
});

afterAll(async () => {
  const { closeDatabase } = await import('../db/client');
  closeDatabase();
  rmSync(sandbox, { recursive: true, force: true });
});

describe('批量导入', () => {
  it('正常导入：标题来自书签文本，不抓元数据，默认未分类', () => {
    const result = bookmarkService.importBookmarks({
      items: [{ url: 'https://example.com/article', title: '示例文章' }],
    });

    expect(result).toEqual({ imported: 1, duplicates: 0, invalid: 0, categoriesCreated: 0 });

    const row = bookmarkRepo.list({ page: 1, pageSize: 10, sort: 'createdAt', order: 'desc' })
      .rows[0];
    expect(row?.title).toBe('示例文章');
    // 导入不抓元数据：状态保持 none，favicon 为空
    expect(row?.metaStatus).toBe('none');
    expect(row?.faviconUrl).toBeNull();
    expect(row?.categoryId).toBeNull();
  });

  it('重复（含已软删占位）与无效地址只计数跳过，不让整批失败', () => {
    makeBookmark('dup-live', 'https://dup.example.com/');
    makeBookmark('dup-gone', 'https://gone.example.com/', { deletedAt: now - 1000 });

    const result = bookmarkService.importBookmarks({
      items: [
        { url: 'https://dup.example.com/' }, // 未删除的重复
        { url: 'https://gone.example.com/' }, // 已软删的也占唯一键
        { url: 'javascript:alert(1)' }, // 协议不支持
        { url: 'not a url' }, // 格式非法
        { url: 'https://fresh.example.com/ok', title: '新的' }, // 唯一能进的
      ],
    });

    expect(result.imported).toBe(1);
    expect(result.duplicates).toBe(2);
    expect(result.invalid).toBe(2);
  });

  it('folderAsCategory 开启：按文件夹建分类，同名（忽略大小写）复用', () => {
    const result = bookmarkService.importBookmarks({
      items: [
        { url: 'https://a.example.com/', title: 'A', folder: 'Dev' },
        { url: 'https://b.example.com/', title: 'B', folder: 'dev' },
        { url: 'https://c.example.com/', title: 'C', folder: 'dev' },
      ],
      folderAsCategory: true,
    });

    // 三个文件夹名只建出一个分类
    expect(result.categoriesCreated).toBe(1);
    expect(result.imported).toBe(3);

    const category = bookmarkRepo.findCategoryByName('dev');
    expect(category).not.toBeNull();

    const rows = bookmarkRepo.list({
      page: 1,
      pageSize: 50,
      sort: 'createdAt',
      order: 'desc',
    }).rows;
    const imported = rows.filter((row) =>
      ['a.example.com', 'b.example.com', 'c.example.com'].includes(row.domain),
    );
    expect(imported).toHaveLength(3);
    expect(imported.every((row) => row.categoryId === category?.id)).toBe(true);
  });

  it('folderAsCategory 关闭：全部进指定分类，不新建分类', () => {
    makeCategory('cat-target', '阅读清单');
    const before = bookmarkRepo.listCategories().length;

    const result = bookmarkService.importBookmarks({
      items: [
        { url: 'https://d.example.com/', title: 'D', folder: '不该变成分类' },
        { url: 'https://e.example.com/', title: 'E' },
      ],
      categoryId: 'cat-target',
      folderAsCategory: false,
    });

    expect(result.imported).toBe(2);
    expect(result.categoriesCreated).toBe(0);
    expect(bookmarkRepo.listCategories().length).toBe(before);

    const rows = bookmarkRepo.list({
      page: 1,
      pageSize: 50,
      sort: 'createdAt',
      order: 'desc',
    }).rows;
    const imported = rows.filter((row) => ['d.example.com', 'e.example.com'].includes(row.domain));
    expect(imported.every((row) => row.categoryId === 'cat-target')).toBe(true);
  });

  it('folderAsCategory 开启但没有 folder 的条目：落到指定分类', () => {
    makeCategory('cat-fallback', '兜底');

    const result = bookmarkService.importBookmarks({
      items: [{ url: 'https://f.example.com/', title: 'F' }],
      categoryId: 'cat-fallback',
      folderAsCategory: true,
    });

    expect(result.imported).toBe(1);
    expect(result.categoriesCreated).toBe(0);

    const row = bookmarkRepo.list({ page: 1, pageSize: 50, sort: 'createdAt', order: 'desc' })
      .rows[0];
    expect(row?.categoryId).toBe('cat-fallback');
  });
});

describe('导出', () => {
  it('生成 Netscape HTML：分类映射文件夹、未分类在顶层、特殊字符转义', () => {
    makeCategory('cat-exp', '前端 & 后端');
    makeBookmark('exp-tagged', 'https://tag.example.com/page', {
      title: '带<b>标签</b>的标题',
      categoryId: 'cat-exp',
    });
    makeBookmark('exp-loose', 'https://loose.example.com/', { title: '未分类的' });

    const result = bookmarkService.exportBookmarks();

    // 测试用例共享同一个沙箱库，前面导入用例的数据也会被导出，
    // 因此只断言「至少包含本用例造的两条」，不锁定总数
    expect(result.count).toBeGreaterThanOrEqual(2);
    expect(result.content).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    // 分类名与标题都要转义，否则浏览器导入时结构会被打乱
    expect(result.content).toContain('<DT><H3>前端 &amp; 后端</H3>');
    expect(result.content).toContain('<DT><A HREF="https://tag.example.com/page"');
    expect(result.content).toContain('带&lt;b&gt;标签&lt;/b&gt;的标题');
    // 未分类（categoryId 为 null 排最前）的条目在文件夹段之外
    expect(result.content.indexOf('loose.example.com')).toBeLessThan(
      result.content.indexOf('<DT><H3>'),
    );
  });

  it('导出的地址再导入不会产生新增（全部命中重复）', () => {
    const exported = bookmarkService.exportBookmarks();
    // 从导出的 HTML 里提取全部地址（模拟「导出 → 换台机器 → 导回」）
    const urls = [...exported.content.matchAll(/HREF="([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(urls.length).toBeGreaterThan(0);

    const result = bookmarkService.importBookmarks({
      items: urls.map((url) => ({ url })),
    });

    expect(result.imported).toBe(0);
    expect(result.duplicates).toBe(urls.length);
  });
});
