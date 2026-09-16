import type { CreateTagInput, Tag, TagWithUsage, UpdateTagInput } from '@workbench/shared';
import { ulid } from '../lib/ulid';
import { errors } from '../lib/errors';
import * as tagRepo from '../repositories/tag.repo';

/**
 * 标签服务。
 *
 * 标签是纯组织手段：删标签只解除关联，**不影响**待办/笔记本身。
 */

/**
 * 行 → DTO。
 *
 * @param row 标签行
 * @returns 对外的标签对象
 */
function toDto(row: tagRepo.TagRow): Tag {
  return {
    id: row.id,
    name: row.name,
    color: row.color as Tag['color'],
    createdAt: row.createdAt,
  };
}

/**
 * 列出全部标签（含使用次数）。
 *
 * 用量走**跨模块合计**（`listWithGlobalUsage`）：这个接口是全局标签字典，
 * 标签选择器与标签云都读它。只算待办的话，一个只被笔记用过的标签
 * 会显示用量 0 —— 而它明明在用。
 *
 * @returns 按使用次数倒序的标签列表
 */
export function listTags(): TagWithUsage[] {
  return tagRepo.listWithGlobalUsage().map((row) => ({
    ...toDto(row),
    usageCount: Number(row.usageCount),
  }));
}

/**
 * 创建标签。
 *
 * @param input 创建入参
 * @returns 新建的标签
 * @throws AppError(CONFLICT) 标签名已存在
 */
export function createTag(input: CreateTagInput): Tag {
  if (tagRepo.findByName(input.name)) {
    throw errors.conflict(`标签「${input.name}」已存在`);
  }

  const now = Date.now();
  const row: tagRepo.TagRow = {
    id: ulid(now),
    name: input.name,
    color: input.color ?? null,
    createdAt: now,
  };

  tagRepo.insert(row);
  return toDto(row);
}

/**
 * 更新标签。
 *
 * @param id 标签 id
 * @param input 更新入参
 * @returns 更新后的标签
 * @throws AppError(NOT_FOUND) 标签不存在
 * @throws AppError(CONFLICT) 改名后与已有标签重名
 */
export function updateTag(id: string, input: UpdateTagInput): Tag {
  const existing = tagRepo.findById(id);
  if (!existing) throw errors.notFound('标签');

  if (input.name !== undefined && input.name !== existing.name) {
    const duplicate = tagRepo.findByName(input.name);
    if (duplicate && duplicate.id !== id) {
      throw errors.conflict(`标签「${input.name}」已存在`);
    }
  }

  const patch: Partial<Pick<tagRepo.TagRow, 'name' | 'color'>> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.color !== undefined) patch.color = input.color;

  if (Object.keys(patch).length > 0) {
    tagRepo.update(id, patch);
  }

  return toDto({ ...existing, ...patch });
}

/**
 * 删除标签。
 *
 * 关联行由外键级联清理，**不删除**任何待办 —— 标签是组织手段而非内容。
 * 这个区别很重要：用户删标签的意图通常是「不想再用这个分类」，
 * 而不是「把这个分类下的所有任务都删掉」。
 *
 * @param id 标签 id
 * @throws AppError(NOT_FOUND) 标签不存在
 */
export function deleteTag(id: string): void {
  if (!tagRepo.remove(id)) throw errors.notFound('标签');
}
