import {
  CreateFolderInput,
  CreateNoteInput,
  IdParam,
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
}
