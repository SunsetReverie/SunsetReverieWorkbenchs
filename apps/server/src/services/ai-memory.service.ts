import type { AiMemory, CreateMemoryInput } from '@workbench/shared';
import { errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as memoryRepo from '../repositories/ai-memory.repo';
import { removeEntity, syncEntity } from './embedding.service';

/**
 * AI 记忆服务。
 *
 * 记忆是「给 AI 用的小知识」：每次对话开始全量注入系统提示词，
 * 模型经 save_memory / delete_memory 工具维护（写操作二次确认），
 * 用户也可以在设置页手动增删 —— 三条路径共用这里的同一份校验与同步逻辑。
 */

/** 记忆行 → DTO（结构化入参：新建时传入的 insert 行也能直接转换） */
function toDto(row: {
  id: string;
  content: string;
  category: string;
  createdAt: number;
  updatedAt: number;
}): AiMemory {
  return {
    id: row.id,
    content: row.content,
    category: row.category as AiMemory['category'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 全量列出记忆。
 *
 * @returns 记忆列表（按创建时间升序）
 */
export function listMemories(): AiMemory[] {
  return memoryRepo.listAll().map(toDto);
}

/**
 * 按 id 查记忆。
 *
 * @param id 记忆 id
 * @returns 记忆
 * @throws AppError(NOT_FOUND) 记忆不存在
 */
export function getMemory(id: string): AiMemory {
  const row = memoryRepo.findById(id);
  if (!row) throw errors.notFound('记忆');
  return toDto(row);
}

/**
 * 新建记忆。
 *
 * 向量同步是 fire-and-forget：失败只影响语义检索的覆盖度，
 * 绝不能让它把「保存记忆」这个主流程拖垮。
 *
 * @param input 创建入参
 * @returns 新建的记忆
 */
export function createMemory(input: CreateMemoryInput): AiMemory {
  const now = Date.now();
  const row: memoryRepo.MemoryInsert = {
    id: ulid(now),
    content: input.content,
    category: input.category,
    createdAt: now,
    updatedAt: now,
  };

  memoryRepo.insert(row);
  syncEntity('memory', row.id, input.content);
  // insert 行的 category 因 schema default 而可选；这里显式展开确保类型收窄
  return toDto({ ...row, category: input.category });
}

/**
 * 删除记忆（连同它的向量）。
 *
 * @param id 记忆 id
 * @throws AppError(NOT_FOUND) 记忆不存在
 */
export function deleteMemory(id: string): void {
  if (!memoryRepo.remove(id)) throw errors.notFound('记忆');
  removeEntity('memory', id);
}
