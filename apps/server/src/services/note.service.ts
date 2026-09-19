import {
  buildExcerptFromMarkdown,
  buildNoteDocument,
  buildNoteFileName,
  countWords,
  decodeMarkdown,
  deriveNoteTitle,
  isEmptyDocument,
  splitFrontmatter,
} from '@workbench/core';
import {
  ERROR_CODES,
  type CreateFolderInput,
  type CreateNoteInput,
  type Note,
  type NoteDetail,
  type NoteFolderWithCount,
  type NoteImportIssue,
  type NoteImportResult,
  type NoteListQuery,
  type Paginated,
  type UpdateFolderInput,
  type UpdateNoteInput,
} from '@workbench/shared';
import type { MultipartFile } from '@fastify/multipart';
import { AppError, errors } from '../lib/errors';
import { drain, readTextPart } from '../lib/multipart';
import { ulid } from '../lib/ulid';
import * as noteRepo from '../repositories/note.repo';
import * as tagRepo from '../repositories/tag.repo';
import { indexEntity, unindexEntity } from './search.service';
import { removeEntity, syncEntity } from './embedding.service';

/**
 * 笔记服务。
 *
 * 职责边界与待办一致：可计算的规则（摘要、字数）放在 `packages/core` 的纯函数里，
 * 本层负责编排 IO、抛业务异常，以及**同步全文索引**。
 */

/** 摘要长度上限（列表一行放不下更多） */
const EXCERPT_MAX_LENGTH = 120;

/**
 * 笔记行 → DTO（不含正文）。
 *
 * @param row 笔记行（或列表行）
 * @param tagIds 关联标签 id
 * @returns 对外的笔记对象
 */
function toDto(row: noteRepo.NoteListRow, tagIds: readonly string[]): Note {
  return {
    id: row.id,
    title: row.title,
    folderId: row.folderId,
    excerpt: row.excerpt ?? '',
    wordCount: row.wordCount,
    isPinned: row.isPinned,
    pinnedAt: row.pinnedAt,
    tagIds: [...tagIds],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 批量转 DTO（一次性补齐标签，避免 N+1）。
 *
 * @param rows 笔记行列表
 * @returns DTO 列表
 */
function toDtoList(rows: noteRepo.NoteListRow[]): Note[] {
  const tagMap = noteRepo.findTagIdsByNoteIds(rows.map((row) => row.id));
  return rows.map((row) => toDto(row, tagMap.get(row.id) ?? []));
}

/**
 * 过滤出真实存在的标签 id。
 *
 * @param tagIds 候选标签 id
 * @returns 真实存在的 id
 */
function normalizeTagIds(tagIds: readonly string[] | undefined): string[] {
  if (!tagIds || tagIds.length === 0) return [];
  // scope 条件同时挡住跨域引用：把待办标签挂到笔记上会被静默剔除
  return tagRepo.filterExistingIds('note', [...new Set(tagIds)]);
}

/**
 * 标记笔记已删除时，同步移除其索引。
 *
 * 单独抽出来是因为「软删」在本项目有多处入口（删除、将来可能的回收站清理），
 * 而漏掉索引同步的表现是「搜到了、点进去说不存在」—— 很难联想到是索引问题。
 *
 * @param entityId 笔记 id
 */
function dropIndex(entityId: string): void {
  unindexEntity('note', entityId);
}

/**
 * 分页查询笔记列表。
 *
 * @param query 已校验的查询参数
 * @returns 分页结果（不含正文）
 */
export function listNotes(query: NoteListQuery): Paginated<Note> {
  const { rows, total } = noteRepo.list(query);
  return { list: toDtoList(rows), total, page: query.page, pageSize: query.pageSize };
}

/**
 * 查笔记详情（含完整正文）。
 *
 * @param id 笔记 id
 * @returns 详情
 * @throws AppError(NOT_FOUND) 笔记不存在
 */
export function getNote(id: string): NoteDetail {
  const row = noteRepo.findById(id);
  if (!row) throw errors.notFound('笔记');

  const tagIds = noteRepo.findTagIdsByNoteIds([id]).get(id) ?? [];
  return { ...toDto(row, tagIds), contentMd: row.contentMd };
}

/**
 * 创建笔记。
 *
 * @param input 创建入参
 * @returns 新建的笔记（不含正文，前端创建后立即拉详情）
 */
export function createNote(input: CreateNoteInput): Note {
  const now = Date.now();
  const contentMd = input.contentMd ?? '';
  const tagIds = normalizeTagIds(input.tagIds);

  const id = ulid(now);
  noteRepo.insert({
    id,
    title: input.title ?? '',
    folderId: input.folderId ?? null,
    contentMd,
    // 摘要与字数在**服务端**算一次并落库：列表与搜索都用它，
    // 前端再算一遍会让两处口径逐渐漂移
    excerpt: buildExcerptFromMarkdown(contentMd, EXCERPT_MAX_LENGTH),
    wordCount: countWords(contentMd),
    isPinned: false,
    pinnedAt: null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });

  if (tagIds.length > 0) noteRepo.setTags(id, tagIds);

  const row = noteRepo.findById(id);
  if (!row) throw new AppError(ERROR_CODES.DATABASE_ERROR, '创建笔记失败，请重试');

  indexEntity('note', id, row.title, row.contentMd, row.updatedAt);
  // 语义检索向量：fire-and-forget（内部去抖 + 静默失败），不阻塞创建
  syncEntity('note', id, `${row.title}\n${row.contentMd}`);
  return toDto(row, tagIds);
}

/**
 * 更新笔记（自动保存走这里）。
 *
 * @param id 笔记 id
 * @param input 更新入参
 * @returns 更新后的笔记（不含正文）
 * @throws AppError(NOT_FOUND) 笔记不存在
 * @throws AppError(CONFLICT) 乐观锁失败
 */
export function updateNote(id: string, input: UpdateNoteInput): Note {
  const existing = noteRepo.findById(id);
  if (!existing) throw errors.notFound('笔记');

  const { expectedUpdatedAt, tagIds, ...patch } = input;
  const now = Date.now();

  const row: Partial<noteRepo.NoteInsert> = { updatedAt: now };

  if (patch.title !== undefined) row.title = patch.title;
  if (patch.folderId !== undefined) row.folderId = patch.folderId;

  if (patch.contentMd !== undefined) {
    row.contentMd = patch.contentMd;
    // 正文变了才重算摘要与字数：自动保存会高频触发，无谓重算纯属浪费
    row.excerpt = buildExcerptFromMarkdown(patch.contentMd, EXCERPT_MAX_LENGTH);
    row.wordCount = countWords(patch.contentMd);
  }

  if (patch.isPinned !== undefined) {
    row.isPinned = patch.isPinned;
    // 置顶时间由状态推导，不允许前端直接写，否则会出现「置顶但无时间」的顺序抖动
    row.pinnedAt = patch.isPinned ? now : null;
  }

  const updated = noteRepo.update(id, row, expectedUpdatedAt);
  if (!updated) {
    throw new AppError(ERROR_CODES.CONFLICT, '这篇笔记刚刚在别处被修改过，请刷新后再保存');
  }

  if (tagIds !== undefined) noteRepo.setTags(id, normalizeTagIds(tagIds));

  const saved = noteRepo.findById(id);
  if (!saved) throw errors.notFound('笔记');

  // 内容或标题变了都要重建索引：只改标题也会影响搜索命中
  indexEntity('note', id, saved.title, saved.contentMd, saved.updatedAt);
  // 语义检索向量：内部去抖（自动保存高频触发，只有停止编辑后的内容才值得向量化）
  syncEntity('note', id, `${saved.title}\n${saved.contentMd}`);

  // 统一回读标签：无论本次是否改过标签，返回的都应是库里的最新状态
  return toDto(saved, noteRepo.findTagIdsByNoteIds([id]).get(id) ?? []);
}

/**
 * 切换置顶。
 *
 * @param id 笔记 id
 * @returns 更新后的笔记
 */
export function togglePin(id: string): Note {
  const existing = noteRepo.findById(id);
  if (!existing) throw errors.notFound('笔记');

  return updateNote(id, { isPinned: !existing.isPinned });
}

/**
 * 软删除笔记。
 *
 * @param id 笔记 id
 * @throws AppError(NOT_FOUND) 笔记不存在
 */
export function deleteNote(id: string): void {
  if (!noteRepo.softDelete(id, Date.now())) throw errors.notFound('笔记');
  dropIndex(id);
  // 向量一并清掉：软删的笔记不该再被语义检索命中
  removeEntity('note', id);
}

/* ==================== 文件夹 ==================== */

/**
 * 列出文件夹（含笔记数量）。
 *
 * @returns 文件夹列表
 */
export function listFolders(): NoteFolderWithCount[] {
  const counts = noteRepo.countNotesByFolder();
  return noteRepo.listFolders().map((row) => ({
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    noteCount: counts.get(row.id) ?? 0,
  }));
}

/**
 * 创建文件夹。
 *
 * @param input 创建入参
 * @returns 新建的文件夹
 */
export function createFolder(input: CreateFolderInput): NoteFolderWithCount {
  const now = Date.now();
  const row: noteRepo.FolderRow = {
    id: ulid(now),
    name: input.name,
    parentId: input.parentId ?? null,
    sortOrder: noteRepo.listFolders().length,
    createdAt: now,
    updatedAt: now,
  };

  noteRepo.insertFolder(row);
  return { ...row, noteCount: 0 };
}

/**
 * 更新文件夹。
 *
 * @param id 文件夹 id
 * @param input 更新入参
 * @returns 更新后的文件夹
 * @throws AppError(NOT_FOUND) 文件夹不存在
 */
export function updateFolder(id: string, input: UpdateFolderInput): NoteFolderWithCount {
  const existing = noteRepo.findFolderById(id);
  if (!existing) throw errors.notFound('文件夹');

  const patch: Partial<noteRepo.FolderRow> = { updatedAt: Date.now() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.parentId !== undefined) patch.parentId = input.parentId;
  if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;

  noteRepo.updateFolder(id, patch);

  const updated = noteRepo.findFolderById(id);
  if (!updated) throw errors.notFound('文件夹');

  return { ...updated, noteCount: noteRepo.countNotesByFolder().get(id) ?? 0 };
}

/**
 * 删除文件夹。
 *
 * 关联笔记的 `folder_id` 由外键置空，**笔记本身保留** ——
 * 用户删文件夹的意图是「不要这个分类」，不是「删掉里面的内容」。
 *
 * @param id 文件夹 id
 * @throws AppError(NOT_FOUND) 文件夹不存在
 */
export function deleteFolder(id: string): void {
  if (!noteRepo.removeFolder(id)) throw errors.notFound('文件夹');
}

/* ==================== 导入 / 导出 ==================== */

/**
 * 单个导入文件的大小上限。
 *
 * 2 MB 对 Markdown 文本是很宽的余量（一本十万字的中文书大约 300 KB）。
 * 上限存在的意义不是省空间，而是**不让一个误选的文件把内存打满** ——
 * 用户完全可能在选文件时手滑点到一个几十 MB 的日志。
 */
export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;

/** 单次导入的文件数上限（与文件模块一致） */
export const MAX_IMPORT_FILES = 20;

/**
 * 批量导入 `.md`。
 *
 * ## 为什么按文件收集结果而不是整体成败
 *
 * 批量导入里「一个文件坏了」是常态（十年前存的 GBK 编码、空文件、
 * 从别处复制来的半截文件）。整体失败会让人一次只能试一个文件，
 * 而「导入 20 个、成功 18 个、2 个说明原因」才是可用的行为。
 *
 * ## 用**原始**文件名回报问题
 *
 * 净化后的名字可能和用户在磁盘上看到的不一样（非法字符被替换成 `_`），
 * 拿它去对号会让人怀疑自己选错了文件。
 *
 * @param parts multipart 的文件部分（按序迭代）
 * @param folderId 目标文件夹；不传表示未归类
 * @returns 导入结果
 * @throws AppError(NOT_FOUND) 目标文件夹不存在
 */
export async function importNotes(
  parts: AsyncIterable<MultipartFile>,
  folderId?: string,
): Promise<NoteImportResult> {
  /*
   * 文件夹先校验一次。
   *
   * 这是**请求级**参数，不是某个文件的问题 —— 它错了就该整个请求失败，
   * 而不是给 20 个文件各报一遍「文件夹不存在」。
   * 不校验的话，外键约束会在写入时才抛，报出来是一句数据库错误，
   * 用户看不出问题在哪。
   */
  if (folderId && !noteRepo.findFolderById(folderId)) {
    throw errors.notFound('文件夹');
  }

  const imported: Note[] = [];
  const skipped: NoteImportIssue[] = [];
  /*
   * ⚠️ 变量名不能叫 `errors`：那会遮蔽从 `../lib/errors` 导入的同名帮助函数，
   * 于是上面的 `errors.notFound('文件夹')` 会变成「在数组上调用 notFound」。
   * 类型检查会挡住这种问题，但改个名字比记住这个坑更省事。
   */
  const failures: NoteImportIssue[] = [];

  for await (const part of parts) {
    const rawName = part.filename ?? '未命名.md';

    try {
      const buffer = await readTextPart(part, MAX_IMPORT_BYTES);
      const decoded = decodeMarkdown(buffer);

      /*
       * 编码不对时**不写入**。
       *
       * 宽松解码能把 GBK 的字节解成一串替换字符，于是「导入成功」
       * 而正文全是乱码 —— 那比明确报错更糟：用户以为文件已经进来了，
       * 过一阵回去看才发现内容没了。
       */
      if (!decoded.valid) {
        failures.push({
          name: rawName,
          reason: '不是 UTF-8 编码（可能是 GBK / GB18030），请先转成 UTF-8 再导入',
        });
        continue;
      }

      if (isEmptyDocument(decoded.text)) {
        skipped.push({ name: rawName, reason: '文件没有正文内容' });
        continue;
      }

      const note = createNote({
        title: deriveNoteTitle(rawName, decoded.text),
        folderId: folderId ?? null,
        // 剥掉 frontmatter 后再存：它是元数据，不是正文
        contentMd: splitFrontmatter(decoded.text).body,
      });

      imported.push(note);
    } catch (error) {
      // 失败也要把流排空，否则后面的 part 读不到（见 lib/multipart.ts）
      await drain(part.file);

      failures.push({
        name: rawName,
        reason: error instanceof AppError ? error.message : '读取失败',
      });
    }
  }

  return { imported, skipped, errors: failures };
}

/**
 * 导出为 `.md`。
 *
 * 返回文件名与内容，由路由负责拼 `Content-Disposition` ——
 * 响应头的构造（含 `\r\n` 注入防护）在 core 的 `buildContentDisposition` 里，
 * 那里已经有测试盯着，不在服务层重写一遍。
 *
 * @param id 笔记 id
 * @returns 文件名与内容
 * @throws AppError(NOT_FOUND) 笔记不存在
 */
export function exportNote(id: string): { fileName: string; content: string } {
  const note = getNote(id);

  return {
    fileName: buildNoteFileName(note.title),
    content: buildNoteDocument({
      title: note.title,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      contentMd: note.contentMd,
    }),
  };
}
