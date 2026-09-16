import { buildExcerptFromMarkdown, countWords } from '@workbench/core';
import {
  ERROR_CODES,
  type CreateFolderInput,
  type CreateNoteInput,
  type Note,
  type NoteDetail,
  type NoteFolderWithCount,
  type NoteListQuery,
  type Paginated,
  type UpdateFolderInput,
  type UpdateNoteInput,
} from '@workbench/shared';
import { AppError, errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as noteRepo from '../repositories/note.repo';
import * as tagRepo from '../repositories/tag.repo';
import { indexEntity, unindexEntity } from './search.service';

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
  return tagRepo.filterExistingIds([...new Set(tagIds)]);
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
