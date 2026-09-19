import { createReadStream } from 'node:fs';
import type { MultipartFile } from '@fastify/multipart';
import {
  buildContentDisposition,
  formatContentRange,
  formatUnsatisfiedRange,
  isInlineAllowed,
  parseByteRange,
} from '@workbench/core';
import {
  CreateFileFolderInput,
  ERROR_CODES,
  FileListQuery,
  IdParam,
  RawFileQuery,
  TrashListQuery,
  UpdateFileInput,
  UpdateFileFolderInput,
  UploadFileQuery,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { AppError } from '../lib/errors';
import { ok, okEmpty } from '../lib/response';
import { MAX_FILE_BYTES, resolveStoragePath } from '../lib/storage';
import { requireAuth } from '../plugins/auth';
import * as fileService from '../services/file.service';

/**
 * 文件路由。
 *
 * 与其它模块最大的不同在 `/files/:id/raw`：它是全项目唯一**直接回文件流**的接口，
 * 因此响应头里的每一个字段都必须由服务端决定（类型、处置方式、范围），
 * 不能有任何一项来自客户端声明。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function fileRoutes(app: AppFastify): Promise<void> {
  /* ---------- 文件夹 ---------- */

  app.get('/file-folders', { preHandler: requireAuth }, () => ok(fileService.listFolders()));

  app.post(
    '/file-folders',
    { preHandler: requireAuth, schema: { body: CreateFileFolderInput } },
    (request, reply) => reply.status(201).send(ok(fileService.createFolder(request.body))),
  );

  app.patch(
    '/file-folders/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateFileFolderInput } },
    (request) => ok(fileService.updateFolder(request.params.id, request.body)),
  );

  app.delete(
    '/file-folders/:id',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      fileService.deleteFolder(request.params.id);
      return okEmpty();
    },
  );

  /* ---------- 存储概览 ---------- */

  app.get('/files/storage-overview', { preHandler: requireAuth }, async () =>
    ok(await fileService.storageOverview()),
  );

  /* ---------- 回收站 ---------- */

  /**
   * 回收站相关路由刻意注册在 `/files/:id` **之前**：
   * Fastify 的静态段优先于参数段，顺序不影响匹配结果，
   * 但放在一起并写明意图，能避免后来者把 `/files/trash` 误当成 `:id` 的冲突。
   */
  app.get(
    '/files/trash',
    { preHandler: requireAuth, schema: { querystring: TrashListQuery } },
    (request) => ok(fileService.listTrash(request.query)),
  );

  app.post('/files/trash/empty', { preHandler: requireAuth }, async () =>
    ok(await fileService.emptyTrash()),
  );

  app.post(
    '/files/:id/restore',
    { preHandler: requireAuth, schema: { params: IdParam } },
    async (request) => ok(await fileService.restoreFile(request.params.id)),
  );

  app.delete(
    '/files/:id/purge',
    { preHandler: requireAuth, schema: { params: IdParam } },
    async (request) => {
      await fileService.purgeFile(request.params.id);
      return okEmpty();
    },
  );

  /* ---------- 列表与增删改 ---------- */

  app.get(
    '/files',
    { preHandler: requireAuth, schema: { querystring: FileListQuery } },
    (request) => ok(fileService.listFiles(request.query)),
  );

  /**
   * 上传（multipart/form-data，字段名 `files`）。
   *
   * `limits` 里的两项都是必需的：
   * - `fileSize`：单文件上限。**这不是可选的** —— 没有它，一个 10GB 的上传
   *   会把磁盘写满才发现不对。
   * - `files`：单请求文件数上限。防止一个请求塞进上万个 part。
   *
   * 注意 multipart 命中 `fileSize` 时**不会抛错**，而是把流截断并置
   * `truncated` 标记；这一点由服务层显式检查（见 file.service.ts）。
   */
  app.post(
    '/files',
    {
      preHandler: requireAuth,
      schema: { querystring: UploadFileQuery },
    },
    async (request, reply) => {
      const parts = request.parts({
        limits: { fileSize: MAX_FILE_BYTES, files: fileService.MAX_FILES_PER_REQUEST },
      });

      const files: AsyncIterable<MultipartFile> = {
        async *[Symbol.asyncIterator]() {
          for await (const part of parts) {
            // 表单里可能混有普通字段（如备注），它们没有 file 流，跳过即可
            if (part.type === 'file') yield part;
          }
        },
      };

      const result = await fileService.uploadMany(files, request.query.folderId);
      return reply.status(201).send(ok(result));
    },
  );

  app.get('/files/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) =>
    ok(fileService.getFile(request.params.id)),
  );

  app.patch(
    '/files/:id',
    { preHandler: requireAuth, schema: { params: IdParam, body: UpdateFileInput } },
    (request) => ok(fileService.updateFile(request.params.id, request.body)),
  );

  app.delete('/files/:id', { preHandler: requireAuth, schema: { params: IdParam } }, (request) => {
    fileService.deleteFile(request.params.id);
    return okEmpty();
  });

  app.post(
    '/files/:id/star',
    { preHandler: requireAuth, schema: { params: IdParam } },
    (request) => {
      const current = fileService.getFile(request.params.id);
      return ok(fileService.updateFile(request.params.id, { isStarred: !current.isStarred }));
    },
  );

  /**
   * 原始文件流（支持 `Range`）。
   *
   * 响应头完全由服务端决定，三处刻意的选择：
   *
   * 1. **Content-Type 查白名单表**（`mime` 字段），绝不回显客户端声明 ——
   *    否则一个 `.svg` 只要声明成 `image/png`，浏览器就会按图片渲染却执行其中的脚本。
   * 2. **`inline` 只放给图片与 PDF**。SVG 强制降级为 `attachment`：
   *    它是 XML，可以内嵌脚本，内联渲染等于在应用源上执行用户上传的内容。
   * 3. **`X-Content-Type-Options: nosniff`**（全局已设）配合上面的类型，
   *    让浏览器不自行「猜」出更危险的类型。
   */
  app.get(
    '/files/:id/raw',
    { preHandler: requireAuth, schema: { params: IdParam, querystring: RawFileQuery } },
    async (request, reply) => {
      const row = await fileService.getRawFileRow(request.params.id);
      const ext = row.ext ?? '';

      let absolute: string;
      try {
        absolute = resolveStoragePath(row.storagePath);
      } catch {
        // 路径来自数据库，理论上不会越界；一旦越界说明记录已被外部改坏，
        // 报「存储异常」而不是让一个 500 裸奔出去
        throw new AppError(ERROR_CODES.STORAGE_ERROR, '文件路径异常');
      }

      // 即使客户端要 inline，不允许的类型也必须降级为下载
      const wantsInline = request.query.disposition === 'inline';
      const disposition = wantsInline && isInlineAllowed(ext) ? 'inline' : 'attachment';

      const range = parseByteRange(request.headers.range, row.size);

      if (range.kind === 'unsatisfiable') {
        return reply.status(416).header('Content-Range', formatUnsatisfiedRange(row.size)).send({
          code: ERROR_CODES.VALIDATION_FAILED,
          data: null,
          message: '请求的字节范围无法满足',
        });
      }

      reply
        .header('Content-Type', row.mime ?? 'application/octet-stream')
        .header('Content-Disposition', buildContentDisposition(row.name, disposition))
        .header('Accept-Ranges', 'bytes')
        // 附件用 private：这是本机私有数据，任何中间缓存都不该留存
        .header('Cache-Control', 'private, max-age=0, must-revalidate');

      if (range.kind === 'partial') {
        reply
          .status(206)
          .header('Content-Range', formatContentRange(range.start, range.end, row.size))
          .header('Content-Length', `${range.end - range.start + 1}`);

        return reply.send(createReadStream(absolute, { start: range.start, end: range.end }));
      }

      reply.header('Content-Length', `${row.size}`);
      return reply.send(createReadStream(absolute));
    },
  );
}

/*
 * 说明：multipart 的大小/数量超限由库自己抛错（message 里带
 * `FST_REQ_FILE_TOO_LARGE` / `FST_FILES_LIMIT`）。这里**不**去替换全局错误处理器 ——
 * `setErrorHandler` 是整体覆盖而非叠加，在这里注册会把 app.ts 里那套
 * 「Zod 字段级错误 / 401 / 业务异常」的处理全部顶掉，且不会有任何编译期提示。
 *
 * 因此翻译工作放在 app.ts 的全局处理器里统一做（见那里的 multipart 分支）。
 */
