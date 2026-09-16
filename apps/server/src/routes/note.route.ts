import type { MultipartFile } from '@fastify/multipart';
import { buildContentDisposition } from '@workbench/core';
import {
  CreateFolderInput,
  CreateNoteInput,
  IdParam,
  ImportNotesQuery,
  NoteListQuery,
  UpdateFolderInput,
  UpdateNoteInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as noteService from '../services/note.service';

/**
 * 笔记与文件夹路由。
 *
 * 约定：**列表不返回正文**（`contentMd`），详情与保存才返回。
 * 正文可能几十 KB，列表一次 50 条就是几 MB —— 这个区分由
 * `NoteListRow` 类型在编译期保证，不靠调用方自觉。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function noteRoutes(app: AppFastify): Promise<void> {
  /* ---------- 文件夹 ---------- */

  /** 文件夹列表（含笔记数量） */
  app.get('/note-folders', { preHandler: requireAuth }, () => ok(noteService.listFolders()));

  /** 创建文件夹 */
  app.post(
    '/note-folders',
    { preHandler: requireAuth, schema: { body: CreateFolderInput } },
    (request, reply) => reply.status(201).send(ok(noteService.createFolder(request.body))),
  );

  /** 重命名 / 移动文件夹 */
  app.patch(
    '/note-folders/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateFolderInput } },
    (request) => ok(noteService.updateFolder(request.params.id, request.body)),
  );

  /** 删除文件夹（笔记保留，仅解除归类） */
  app.delete(
    '/note-folders/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      noteService.deleteFolder(request.params.id);
      return okEmpty();
    },
  );

  /* ---------- 笔记 ---------- */

  /** 列表（支持文件夹、标签、关键词、置顶筛选；不含正文） */
  app.get(
    '/notes',
    { preHandler: requireAuth, schema: { querystring: NoteListQuery } },
    (request) => ok(noteService.listNotes(request.query)),
  );

  /** 详情（含完整 Markdown 正文） */
  app.get('/notes/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) =>
    ok(noteService.getNote(request.params.id)),
  );

  /** 创建 */
  app.post(
    '/notes',
    { preHandler: requireAuth, schema: { body: CreateNoteInput } },
    (request, reply) => reply.status(201).send(ok(noteService.createNote(request.body))),
  );

  /** 保存（自动保存即走此接口，可传 expectedUpdatedAt 做冲突提示） */
  app.patch(
    '/notes/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateNoteInput } },
    (request) => ok(noteService.updateNote(request.params.id, request.body)),
  );

  /** 软删除 */
  app.delete('/notes/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) => {
    noteService.deleteNote(request.params.id);
    return okEmpty();
  });

  /** 置顶 / 取消置顶 */
  app.post('/notes/:id/pin', { preHandler: requireAuth, schema: { params: IdParam } }, (request) =>
    ok(noteService.togglePin(request.params.id)),
  );

  /* ---------- 导入 / 导出 ---------- */

  /**
   * 导入 `.md`（multipart/form-data，字段名 `files`，支持多文件）。
   *
   * `limits` 的两项都是必需的：
   * - `fileSize`：单文件上限。没有它，一个误选的几十 MB 文件会被整个读进内存。
   * - `files`：单请求文件数上限，防止一个请求塞进上万个 part。
   *
   * ⚠️ 命中 `fileSize` 时库**不抛错**，而是把流截断并置 `truncated`。
   * 这一点由 `lib/multipart.ts` 的 `readTextPart` 显式检查 ——
   * 不检查的话会把**被腰斩的正文**当成完整内容存下来。
   *
   * 响应 `{ imported, skipped, errors[] }`：批量导入里「一个文件坏了」是常态，
   * 因此按文件收集结果，而不是整体成败。
   */
  app.post(
    '/notes/import',
    { preHandler: requireAuth, schema: { querystring: ImportNotesQuery } },
    async (request, reply) => {
      const parts = request.parts({
        limits: {
          fileSize: noteService.MAX_IMPORT_BYTES,
          files: noteService.MAX_IMPORT_FILES,
        },
      });

      const files: AsyncIterable<MultipartFile> = {
        async *[Symbol.asyncIterator]() {
          for await (const part of parts) {
            // 表单里可能混有普通字段，它们没有 file 流
            if (part.type === 'file') yield part;
          }
        },
      };

      const result = await noteService.importNotes(files, request.query.folderId);
      return reply.status(201).send(ok(result));
    },
  );

  /**
   * 导出为 `.md`。
   *
   * 这里返回的不是 JSON，因此不走 `ok()` 包装 —— 浏览器直接下载文件时
   * 拿到 `{"code":0,...}` 是没法用的。
   *
   * `Content-Disposition` 由 core 的 `buildContentDisposition` 构造：
   * 它会剥掉控制字符（**响应头注入**防护）并按 RFC 5987 输出中文名。
   * 笔记标题是用户可控的，因此这一步不能自己拼字符串。
   */
  app.get(
    '/notes/:id/export',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request, reply) => {
      const { fileName, content } = noteService.exportNote(request.params.id);

      return (
        reply
          .header('Content-Type', 'text/markdown; charset=utf-8')
          /*
           * `fileName` 已经由服务层过了一遍 `buildNoteFileName`（补扩展名 +
           * 净化）；`buildContentDisposition` 内部还会再净化一次并剥掉控制字符。
           * 两次净化没有副作用（幂等），因此不必在这里再去一次扩展名。
           */
          .header('Content-Disposition', buildContentDisposition(fileName, 'attachment'))
          .send(content)
      );
    },
  );
}
