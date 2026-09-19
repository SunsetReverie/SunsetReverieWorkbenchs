import {
  BookmarkListQuery,
  CreateBookmarkInput,
  CreateCategoryInput,
  FetchMetaInput,
  IdParam,
  ImportBookmarksInput,
  UpdateBookmarkInput,
  UpdateCategoryInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as bookmarkService from '../services/bookmark.service';

/**
 * 收藏与分类路由。
 *
 * 注意 `POST /bookmarks/fetch-meta` 与 `POST /bookmarks/:id/fetch-meta`
 * 是两件不同的事：前者**不落库**（给新建表单预填用），后者**写库**（修正失效信息）。
 * 区分它们是有必要的 —— 新建流程里用户还没决定要不要收藏，
 * 这时就写库会产生一堆「用户取消了」的脏数据。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function bookmarkRoutes(app: AppFastify): Promise<void> {
  /* ---------- 分类 ---------- */

  /** 分类列表（含收藏数量） */
  app.get('/bookmark-categories', { preHandler: requireAuth }, () =>
    ok(bookmarkService.listCategories()),
  );

  /** 创建分类 */
  app.post(
    '/bookmark-categories',
    { preHandler: requireAuth, schema: { body: CreateCategoryInput } },
    (request, reply) => reply.status(201).send(ok(bookmarkService.createCategory(request.body))),
  );

  /** 重命名 / 排序分类 */
  app.patch(
    '/bookmark-categories/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateCategoryInput } },
    (request) => ok(bookmarkService.updateCategory(request.params.id, request.body)),
  );

  /** 删除分类（其下收藏归入未分类，不删收藏） */
  app.delete(
    '/bookmark-categories/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      bookmarkService.deleteCategory(request.params.id);
      return okEmpty();
    },
  );

  /* ---------- 收藏 ---------- */

  /** 列表（分类 / 标签 / 星标 / 关键词筛选） */
  app.get(
    '/bookmarks',
    { preHandler: requireAuth, schema: { querystring: BookmarkListQuery } },
    (request) => ok(bookmarkService.listBookmarks(request.query)),
  );

  /**
   * 预抓取元数据（不落库）。
   *
   * 注册在 `/bookmarks/:id` 之前只是习惯 —— Fastify 的静态路由优先级高于
   * 参数路由，两者不会互相遮蔽。但显式靠前能让读代码的人一眼看出意图。
   */
  app.post(
    '/bookmarks/fetch-meta',
    { preHandler: requireAuth, schema: { body: FetchMetaInput } },
    async (request) => ok(await bookmarkService.previewMeta(request.body.url)),
  );

  /**
   * 批量导入（浏览器书签 HTML 的解析结果）。
   *
   * 解析在前端完成（DOMParser 是现成的，后端不必引 HTML 解析器），
   * 服务端只负责逐条规范化、查重与落库；单条失败只计数跳过。
   */
  app.post(
    '/bookmarks/import',
    { preHandler: requireAuth, schema: { body: ImportBookmarksInput } },
    (request) => ok(bookmarkService.importBookmarks(request.body)),
  );

  /** 导出全部收藏（Netscape 书签 HTML，浏览器可直接导入） */
  app.get('/bookmarks/export', { preHandler: requireAuth }, () =>
    ok(bookmarkService.exportBookmarks()),
  );

  /** 详情 */
  app.get('/bookmarks/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) =>
    ok(bookmarkService.getBookmark(request.params.id)),
  );

  /** 创建（`fetchMeta: true` 时同步抓取元数据，失败不影响创建） */
  app.post(
    '/bookmarks',
    { preHandler: requireAuth, schema: { body: CreateBookmarkInput } },
    async (request, reply) =>
      reply.status(201).send(ok(await bookmarkService.createBookmark(request.body))),
  );

  /** 更新 */
  app.patch(
    '/bookmarks/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateBookmarkInput } },
    (request) => ok(bookmarkService.updateBookmark(request.params.id, request.body)),
  );

  /** 软删除 */
  app.delete(
    '/bookmarks/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      bookmarkService.deleteBookmark(request.params.id);
      return okEmpty();
    },
  );

  /** 星标切换 */
  app.post(
    '/bookmarks/:id/star',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => ok(bookmarkService.toggleStar(request.params.id)),
  );

  /** 刷新元数据并写库 */
  app.post(
    '/bookmarks/:id/fetch-meta',
    { preHandler: requireAuth, schema: { params: IdParam } },
    async (request) => ok(await bookmarkService.refreshMeta(request.params.id)),
  );
}
