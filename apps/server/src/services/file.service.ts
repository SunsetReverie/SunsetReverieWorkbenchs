import { rm } from 'node:fs/promises';
import type { MultipartFile } from '@fastify/multipart';
import {
  categoryOf,
  extensionOf,
  imageSize,
  isExtensionAllowed,
  isInlineAllowed,
  mimeForExtension,
  sanitizeFileName,
  validateUpload,
  type FileCategory,
} from '@workbench/core';
import {
  ERROR_CODES,
  FILE_CATEGORIES,
  type FileFolder,
  type FileItem,
  type FileListQuery,
  type Paginated,
  type StorageOverview,
  type TrashEmptyResult,
  type TrashListQuery,
  type TrashedFile,
  type UpdateFileInput,
  type CreateFileFolderInput,
  type UpdateFileFolderInput,
  type UploadFailure,
  type UploadResult,
} from '@workbench/shared';
import { AppError, errors } from '../lib/errors';
import { drain } from '../lib/multipart';
import {
  MAX_FILE_BYTES,
  buildStoragePath,
  commitFile,
  databaseFileSize,
  removeStoredFile,
  saveToTemp,
  statStoredFile,
} from '../lib/storage';
import { ulid } from '../lib/ulid';
import * as fileRepo from '../repositories/file.repo';
import { indexEntity, unindexEntity } from './search.service';

/**
 * 文件服务。
 *
 * 本模块特有的复杂度不在数据库，而在**磁盘与数据库的一致性**：
 * 任何一个环节失败都必须把已写下的字节清理掉，否则 uploads 会慢慢被
 * 「有文件没记录」的孤儿占满，而且不会有任何报错提醒你。
 *
 * 因此本文件的写法是「先落盘到临时位置 → 数据库写入成功后才改名到正式位置」的顺序，
 * 每一步失败都对应一次显式清理。
 */

/** 单次请求最多接收的文件数（防止一个请求塞上万个小文件） */
export const MAX_FILES_PER_REQUEST = 20;

/**
 * 文件行 → DTO。
 *
 * @param row 文件行
 * @returns 对外的文件对象
 */
function toDto(row: fileRepo.FileRow): FileItem {
  const ext = row.ext ?? '';
  return {
    id: row.id,
    name: row.name,
    ext,
    mime: row.mime ?? mimeForExtension(ext),
    size: row.size,
    folderId: row.folderId,
    // 只暴露前 16 位：完整 sha256 对前端没有用途，只会让列表响应变臃肿
    checksum: (row.checksum ?? '').slice(0, 16),
    width: row.width,
    height: row.height,
    isStarred: row.isStarred,
    // 是否可预览由服务端算好，前端不必再实现一遍同样的白名单
    previewable: isInlineAllowed(ext),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 把上传流读干净（丢弃内容）。
 *
 * 这一步不是可选的：multipart 解析器要求每个 part 都被消费掉，
 * 否则后续 part 读不到、请求永远不返回。因此**每个提前拒绝的分支
 * 都必须先把流排空再抛错**。
 *
 * ⚠️ 开头那两句短路判断是必须的，不是「防御性编程」：
 * 对一个**已经读完**的流再 `resume()`，`end` 事件不会再触发第二次，
 * 而这里正等着那个事件 —— 结果是上传接口永久挂起、客户端超时、
 * 服务端不留任何错误日志。这个 bug 真实发生过（拒绝重复排空的路径）。
 *
 * @param stream 上传流
 */

/**
 * 把「保存阶段」抛出的各种错误翻译成业务错误。
 *
 * @param error 原始错误
 * @returns 业务错误
 */
function translateSaveError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  const message = error instanceof Error ? error.message : String(error);

  if (message.startsWith('FILE_TOO_LARGE:') || message.includes('FST_REQ_FILE_TOO_LARGE')) {
    return new AppError(
      ERROR_CODES.FILE_TOO_LARGE,
      `文件超过 ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB 上限`,
    );
  }

  // 磁盘不可写 / 空间不足等：**不能报成数据库错误**，排查方向完全不同
  return new AppError(ERROR_CODES.STORAGE_ERROR, '文件写入失败，请检查磁盘空间');
}

/**
 * 解析上传的目标文件夹。
 *
 * 若目标文件夹设了 `autoRule = 'month'`（设计稿的「截图」文件夹就是这么用的），
 * 则自动下沉到一个按 `YYYY-MM` 命名的子文件夹，不存在就顺手创建。
 *
 * @param folderId 前端指定的文件夹 id（可为空）
 * @param at 上传时间
 * @returns 最终落库的文件夹 id；根目录返回 null
 * @throws AppError(NOT_FOUND) 指定的文件夹不存在
 */
function resolveTargetFolder(folderId: string | undefined, at: number): string | null {
  if (!folderId) return null;

  const folder = fileRepo.findFolderById(folderId);
  if (!folder) throw errors.notFound('文件夹');

  if (folder.autoRule !== 'month') return folder.id;

  const date = new Date(at);
  const name = `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}`;

  const existing = fileRepo
    .listFolders()
    .find((row) => row.parentId === folder.id && row.name === name);
  if (existing) return existing.id;

  const child: fileRepo.FolderRow = {
    id: ulid(at),
    name,
    parentId: folder.id,
    isStarred: false,
    autoRule: null,
    sortOrder: 0,
    createdAt: at,
  };
  fileRepo.insertFolder(child);
  return child.id;
}

/**
 * 单个文件的上传结果。
 *
 * `deduplicated` 单独回传而不是让调用方去猜：它的含义是
 * **「这次没有重新写任何字节」**，界面据此提示「已在库中，未重复存储」。
 */
export interface UploadOneResult {
  /** 落库后的文件（新建或复用或恢复） */
  item: FileItem;
  /** 是否命中秒传 / 复用（本次未写盘） */
  deduplicated: boolean;
}

/**
 * 上传单个文件。
 *
 * @param part multipart 的文件部分
 * @param folderId 目标文件夹
 * @returns 落库后的文件与是否命中秒传
 * @throws AppError(FILE_TYPE_NOT_ALLOWED) 扩展名不在白名单，或内容与扩展名不符
 * @throws AppError(FILE_TOO_LARGE) 超过大小上限
 * @throws AppError(STORAGE_ERROR) 写盘失败
 */
export async function uploadOne(part: MultipartFile, folderId?: string): Promise<UploadOneResult> {
  const displayName = sanitizeFileName(part.filename ?? '');
  const ext = extensionOf(displayName);

  // ---- 第一道闸：扩展名白名单 ----
  // 放在读取内容之前：绝大多数垃圾文件在这里就被挡掉，不必浪费磁盘 IO
  if (!ext || !isExtensionAllowed(ext)) {
    await drain(part.file);
    throw new AppError(
      ERROR_CODES.FILE_TYPE_NOT_ALLOWED,
      ext ? `不支持的文件类型 .${ext}` : '文件缺少可识别的扩展名',
    );
  }

  const now = Date.now();

  // ---- 第二道闸：边写临时文件边做文件头校验 ----
  // 校验不通过时整个写入会被中止，临时文件删除，
  // 因此一个 200MB 的 .exe 不会先被完整写进磁盘再被丢掉
  const saved = await saveToTemp(part.file, {
    maxBytes: MAX_FILE_BYTES,
    validateHead: (head) => {
      const verdict = validateUpload(displayName, head);
      if (!verdict.ok) throw new AppError(ERROR_CODES.FILE_TYPE_NOT_ALLOWED, verdict.message);
    },
  }).catch((error: unknown) => {
    throw translateSaveError(error);
  });

  // multipart 的 fileSize 上限命中时不会抛错，而是把流截断并置这个标记 ——
  // 只靠自己的计数器会漏掉它（数据在到达我们之前就被截了）
  if (part.file.truncated === true) {
    await rm(saved.tempPath, { force: true }).catch(() => undefined);
    throw new AppError(
      ERROR_CODES.FILE_TOO_LARGE,
      `文件超过 ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB 上限`,
    );
  }

  // ---- 秒传与恢复 ----
  const existing = fileRepo.findByChecksum(saved.checksum);
  if (existing) {
    const onDisk = await statStoredFile(existing.storagePath);
    const targetFolder = resolveTargetFolder(folderId, now);

    if (existing.deletedAt === null && onDisk !== null) {
      // 内容完全一致且文件在位：直接复用，一个字节都不用再写
      await rm(saved.tempPath, { force: true }).catch(() => undefined);
      return { item: toDto(existing), deduplicated: true };
    }

    /*
     * 走到这里有两种情况，处理方式相同：
     * 1. 同内容的文件在回收站里 —— 用户重新上传说明他就是要它，
     *    报错让他先去回收站翻，体验上说不过去（与收藏的处理刻意不同：
     *    收藏只是一条引用，重新添加成本为零；而文件重新上传要重新选盘）。
     * 2. 回收站里那条记录的物理文件已经不在了（被手工删过）——
     *    此时必须把新写的临时文件补到正式位置，否则记录指向一个不存在的文件。
     */
    const storagePath =
      onDisk !== null ? existing.storagePath : buildStoragePath(existing.id, ext, now);
    if (onDisk === null) await commitFile(saved.tempPath, storagePath);
    else await rm(saved.tempPath, { force: true }).catch(() => undefined);

    fileRepo.restore(existing.id, {
      name: displayName,
      ext,
      mime: mimeForExtension(ext),
      size: saved.size,
      storagePath,
      folderId: targetFolder,
      updatedAt: now,
    });

    const restored = fileRepo.findById(existing.id);
    if (!restored) throw new AppError(ERROR_CODES.STORAGE_ERROR, '恢复文件记录失败');

    indexFile(restored);
    // 物理文件本来就在位时，这次一个字都没写 —— 对用户而言就是秒传
    return { item: toDto(restored), deduplicated: onDisk !== null };
  }

  // ---- 正常路径：改名到正式位置再入库 ----
  const id = ulid(now);
  const storagePath = buildStoragePath(id, ext, now);

  try {
    await commitFile(saved.tempPath, storagePath);
  } catch (error) {
    await rm(saved.tempPath, { force: true }).catch(() => undefined);
    throw translateSaveError(error);
  }

  const size = imageSize(saved.head);
  const targetFolder = resolveTargetFolder(folderId, now);

  try {
    fileRepo.insert({
      id,
      folderId: targetFolder,
      name: displayName,
      ext,
      mime: mimeForExtension(ext),
      size: saved.size,
      storagePath,
      checksum: saved.checksum,
      width: size?.width ?? null,
      height: size?.height ?? null,
      isStarred: false,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  } catch (error) {
    // 并发上传同一个文件时，另一路会先插入成功，这里撞唯一约束。
    // 正确反应是「当成秒传」，而不是报错 —— 用户看来就是传成功了
    if (String(error).includes('UNIQUE constraint failed')) {
      await removeStoredFile(storagePath);
      const winner = fileRepo.findByChecksum(saved.checksum);
      if (winner) return { item: toDto(winner), deduplicated: true };
    }
    // 其它入库失败：把刚改名的文件删掉，避免留下孤儿
    await removeStoredFile(storagePath);
    throw new AppError(ERROR_CODES.STORAGE_ERROR, '文件入库失败');
  }

  const created = fileRepo.findById(id);
  if (!created) throw new AppError(ERROR_CODES.STORAGE_ERROR, '文件入库失败');

  indexFile(created);
  return { item: toDto(created), deduplicated: false };
}

/**
 * 批量上传。
 *
 * 单个文件失败**不影响其它文件**：一次拖 20 个文件、其中一个是 `.exe`，
 * 正确行为是收下 19 个并说明那一个为什么被拒。
 *
 * @param parts 文件部分列表
 * @param folderId 目标文件夹
 * @returns 成功与失败明细
 */
export async function uploadMany(
  parts: AsyncIterable<MultipartFile>,
  folderId?: string,
): Promise<UploadResult> {
  const succeeded: FileItem[] = [];
  const failed: UploadFailure[] = [];
  const deduplicated: string[] = [];

  for await (const part of parts) {
    const rawName = part.filename ?? '未命名文件';
    try {
      const result = await uploadOne(part, folderId);
      succeeded.push(result.item);
      if (result.deduplicated) deduplicated.push(result.item.id);
    } catch (error) {
      // 无论哪种失败都要把流排空，否则后面的 part 读不到
      await drain(part.file);

      const appError = error instanceof AppError ? error : null;
      failed.push({
        // 用**未净化**的原名回报，用户才能对上号是哪个文件
        name: rawName,
        reason: appError?.message ?? '上传失败',
        code: appError?.code ?? ERROR_CODES.STORAGE_ERROR,
      });
    }
  }

  return { succeeded, failed, deduplicated };
}

/**
 * 分页查询文件列表。
 *
 * @param query 查询参数
 * @returns 分页结果
 */
export function listFiles(query: FileListQuery): Paginated<FileItem> {
  const { rows, total } = fileRepo.list(query);
  return { list: rows.map(toDto), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 查单个文件。
 *
 * @param id 文件 id
 * @returns 文件对象
 * @throws AppError(NOT_FOUND) 文件不存在
 */
export function getFile(id: string): FileItem {
  const row = fileRepo.findById(id);
  if (!row) throw errors.notFound('文件');
  return toDto(row);
}

/**
 * 读取原始文件行（供 `/raw` 流式返回使用）。
 *
 * 除了记录本身，还要确认**物理文件确实存在**：
 * 数据库有记录、磁盘没文件的情况在手工清理后会真实出现，
 * 那时应当明确报「文件已丢失」，而不是返回一个空流。
 *
 * @param id 文件 id
 * @returns 文件行
 * @throws AppError(NOT_FOUND) 记录不存在，或物理文件已丢失
 */
export async function getRawFileRow(id: string): Promise<fileRepo.FileRow> {
  const row = fileRepo.findById(id);
  if (!row) throw errors.notFound('文件');

  const size = await statStoredFile(row.storagePath);
  if (size === null) {
    throw new AppError(ERROR_CODES.STORAGE_ERROR, '文件已丢失（记录存在但磁盘上找不到）');
  }

  return row;
}

/**
 * 更新文件（重命名 / 移动 / 星标）。
 *
 * @param id 文件 id
 * @param input 更新入参
 * @returns 更新后的文件
 * @throws AppError(NOT_FOUND) 文件不存在
 */
export function updateFile(id: string, input: UpdateFileInput): FileItem {
  const existing = fileRepo.findById(id);
  if (!existing) throw errors.notFound('文件');

  const patch: Partial<fileRepo.FileInsert> = { updatedAt: Date.now() };

  if (input.name !== undefined) {
    const safeName = sanitizeFileName(input.name);
    const ext = extensionOf(safeName);

    // 改后缀会把「类型」改掉，而磁盘内容没变 —— 那会让 MIME 与内容对不上，
    // 因此只允许改主名，扩展名必须保持不变
    if (!ext || ext !== existing.ext) {
      throw new AppError(ERROR_CODES.FILE_TYPE_NOT_ALLOWED, '不能修改文件扩展名');
    }
    patch.name = safeName;
  }

  if (input.folderId !== undefined) {
    if (input.folderId !== null && !fileRepo.findFolderById(input.folderId)) {
      throw errors.notFound('文件夹');
    }
    patch.folderId = input.folderId;
  }

  if (input.isStarred !== undefined) patch.isStarred = input.isStarred;

  fileRepo.update(id, patch);

  const saved = fileRepo.findById(id);
  if (!saved) throw errors.notFound('文件');

  indexFile(saved);
  return toDto(saved);
}

/**
 * 软删除文件。
 *
 * 物理文件保留 7 天（回收站语义），由 `pnpm gc:files` 清理 ——
 * 误删一个 100MB 的素材却发现无法找回，是比多占 7 天磁盘严重得多的问题。
 *
 * @param id 文件 id
 * @throws AppError(NOT_FOUND) 文件不存在
 */
export function deleteFile(id: string): void {
  if (!fileRepo.softDelete(id, Date.now())) throw errors.notFound('文件');
  unindexEntity('file', id);
}

/* ==================== 回收站 ==================== */

/**
 * 文件行 → 回收站 DTO。
 *
 * 查询条件已保证 `deletedAt` 非空，`??` 只是让类型闭合的兜底
 * （真走到它说明数据被外部改坏，此时用更新时间代替也比 0 强）。
 *
 * @param row 文件行
 * @returns 回收站文件对象
 */
function toTrashDto(row: fileRepo.FileRow): TrashedFile {
  return { ...toDto(row), deletedAt: row.deletedAt ?? row.updatedAt };
}

/**
 * 回收站列表。
 *
 * @param query 查询参数（分页 + 文件名搜索）
 * @returns 分页结果
 */
export function listTrash(query: TrashListQuery): Paginated<TrashedFile> {
  const { rows, total } = fileRepo.listTrashed(query);
  return { list: rows.map(toTrashDto), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 从回收站恢复文件。
 *
 * 恢复前先确认**磁盘文件还在**：保留期内物理文件本应存在，
 * 但「记录在、文件没了」（手工清理过目录）的情况真实存在 ——
 * 此时恢复出来的会是一条打不开的记录，不如明确拒绝。
 *
 * @param id 文件 id
 * @returns 恢复后的文件
 * @throws AppError(NOT_FOUND) 回收站中不存在该文件
 * @throws AppError(STORAGE_ERROR) 物理文件已丢失，无法恢复
 */
export async function restoreFile(id: string): Promise<FileItem> {
  const row = fileRepo.findTrashedById(id);
  if (!row) throw errors.notFound('回收站中的文件');

  const onDisk = await statStoredFile(row.storagePath);
  if (onDisk === null) {
    throw new AppError(ERROR_CODES.STORAGE_ERROR, '文件已丢失（磁盘上找不到），无法恢复');
  }

  fileRepo.restore(id, { updatedAt: Date.now() });

  const restored = fileRepo.findById(id);
  if (!restored) throw errors.notFound('文件');

  indexFile(restored);
  return toDto(restored);
}

/**
 * 彻底删除单个回收站文件（磁盘与数据库记录一起删，**不可恢复**）。
 *
 * 顺序刻意是「先删磁盘、再删记录」：万一删记录前进程被杀，
 * 留下的是一条「文件没了」的回收站记录（用户还能看到并重试），
 * 而不是一条指向已删除文件的悬空记录。
 *
 * @param id 文件 id
 * @throws AppError(NOT_FOUND) 回收站中不存在该文件
 */
export async function purgeFile(id: string): Promise<void> {
  const row = fileRepo.findTrashedById(id);
  if (!row) throw errors.notFound('回收站中的文件');

  await removeStoredFile(row.storagePath);
  fileRepo.hardDelete([id]);
  // 软删时已移出索引；这里再删一次是幂等的兜底，防止任何路径漏删
  unindexEntity('file', id);
}

/**
 * 清空回收站。
 *
 * 与 `purgeFile` 同序：先把磁盘文件全部删掉并累计释放字节数，
 * **最后**才删数据库记录 —— 中途失败时最多留下几条「文件已丢」的记录，
 * 不会出现记录没了、文件却还占着磁盘的孤儿。
 *
 * @returns 删除数量与释放的字节数
 */
export async function emptyTrash(): Promise<TrashEmptyResult> {
  const rows = fileRepo.listAllTrashed();

  let freedBytes = 0;
  for (const row of rows) {
    const size = await statStoredFile(row.storagePath);
    if (size !== null) {
      await removeStoredFile(row.storagePath);
      freedBytes += size;
    }
  }

  fileRepo.hardDelete(rows.map((row) => row.id));

  return { removed: rows.length, freedBytes };
}

/**
 * 存储概览。
 *
 * @returns 总占用、分类占比、回收站数量
 */
export async function storageOverview(): Promise<StorageOverview> {
  const byExt = fileRepo.usageByExt();

  const buckets = new Map<FileCategory, { bytes: number; count: number }>();
  for (const category of FILE_CATEGORIES) buckets.set(category, { bytes: 0, count: 0 });

  let totalBytes = 0;
  let fileCount = 0;

  for (const row of byExt) {
    // 直接查白名单表拿分类。不要试图「用空字节跑一遍上传校验再读它的 category」——
    // 那样图片类会因为「内容不是图片」被判失败，全部落进兜底分类，
    // 统计结果静默全错（这类错误在界面上看不出任何异常，只是数字不对）
    const category = (row.ext ? categoryOf(row.ext) : null) ?? 'document';
    const bucket = buckets.get(category);
    if (bucket) {
      bucket.bytes += row.bytes;
      bucket.count += row.count;
    }
    totalBytes += row.bytes;
    fileCount += row.count;
  }

  return {
    totalBytes,
    fileCount,
    trashedCount: fileRepo.trashedCount(),
    byCategory: FILE_CATEGORIES.map((category) => ({
      category,
      bytes: buckets.get(category)?.bytes ?? 0,
      count: buckets.get(category)?.count ?? 0,
    })),
    databaseBytes: await databaseFileSize(),
  };
}

/* ==================== 文件夹 ==================== */

/**
 * 文件夹行 → DTO。
 *
 * @param row 文件夹行
 * @param stats 该文件夹的统计
 * @returns 对外对象
 */
function toFolderDto(
  row: fileRepo.FolderRow,
  stats: { count: number; bytes: number } | undefined,
): FileFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    isStarred: row.isStarred,
    autoRule: row.autoRule,
    sortOrder: row.sortOrder,
    fileCount: stats?.count ?? 0,
    totalSize: stats?.bytes ?? 0,
    createdAt: row.createdAt,
  };
}

/**
 * 列出文件夹（含文件数与占用）。
 *
 * @returns 文件夹列表
 */
export function listFolders(): FileFolder[] {
  const stats = fileRepo.folderStats();
  return fileRepo.listFolders().map((row) => toFolderDto(row, stats.get(row.id)));
}

/**
 * 创建文件夹。
 *
 * @param input 创建入参
 * @returns 新建的文件夹
 * @throws AppError(CONFLICT) 同级下同名文件夹已存在
 */
export function createFolder(input: CreateFileFolderInput): FileFolder {
  if (input.parentId && !fileRepo.findFolderById(input.parentId)) throw errors.notFound('父文件夹');

  const duplicated = fileRepo
    .listFolders()
    .some(
      (row) =>
        row.parentId === (input.parentId ?? null) &&
        row.name.toLowerCase() === input.name.toLowerCase(),
    );
  if (duplicated) throw new AppError(ERROR_CODES.CONFLICT, '同级下已有同名文件夹');

  const now = Date.now();
  const row: fileRepo.FolderRow = {
    id: ulid(now),
    name: input.name,
    parentId: input.parentId ?? null,
    isStarred: false,
    autoRule: input.autoRule ?? null,
    sortOrder: fileRepo.listFolders().length,
    createdAt: now,
  };

  fileRepo.insertFolder(row);
  return toFolderDto(row, undefined);
}

/**
 * 更新文件夹。
 *
 * @param id 文件夹 id
 * @param input 更新入参
 * @returns 更新后的文件夹
 * @throws AppError(NOT_FOUND) 文件夹不存在
 * @throws AppError(VALIDATION_FAILED) 把文件夹移动到自己或自己的子孙下
 */
export function updateFolder(id: string, input: UpdateFileFolderInput): FileFolder {
  const existing = fileRepo.findFolderById(id);
  if (!existing) throw errors.notFound('文件夹');

  if (input.parentId !== undefined && input.parentId !== null) {
    if (input.parentId === id) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, '不能把文件夹移动到自己里面');
    }
    // 沿 parent 链上溯，防止成环（A 移到 B 下、B 又是 A 的子孙）
    let cursor = fileRepo.findFolderById(input.parentId);
    while (cursor) {
      if (cursor.id === id) {
        throw new AppError(ERROR_CODES.VALIDATION_FAILED, '不能把文件夹移动到它自己的子文件夹下');
      }
      cursor = cursor.parentId ? fileRepo.findFolderById(cursor.parentId) : null;
    }
  }

  const patch: Partial<fileRepo.FolderRow> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.parentId !== undefined) patch.parentId = input.parentId;
  if (input.isStarred !== undefined) patch.isStarred = input.isStarred;
  if (input.autoRule !== undefined) patch.autoRule = input.autoRule;
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;

  fileRepo.updateFolder(id, patch);

  const updated = fileRepo.findFolderById(id);
  if (!updated) throw errors.notFound('文件夹');

  return toFolderDto(updated, fileRepo.folderStats().get(id));
}

/**
 * 删除文件夹（其下文件归入根目录，不删文件）。
 *
 * @param id 文件夹 id
 * @throws AppError(NOT_FOUND) 文件夹不存在
 */
export function deleteFolder(id: string): void {
  if (!fileRepo.removeFolder(id)) throw errors.notFound('文件夹');
}

/**
 * 写入全文索引。
 *
 * @param row 文件行
 */
function indexFile(row: fileRepo.FileRow): void {
  indexEntity('file', row.id, row.name, row.ext ?? '', row.updatedAt);
}
