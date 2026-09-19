import { pickTagColor } from '@workbench/core';
import type {
  CreateTagInput,
  Tag,
  TagScope,
  TagWithUsage,
  UpdateTagInput,
} from '@workbench/shared';
import { ulid } from '../lib/ulid';
import { errors } from '../lib/errors';
import * as tagRepo from '../repositories/tag.repo';

/**
 * 标签服务。
 *
 * 标签按模块隔离（scope）：同名标签在不同模块互不冲突。
 * 标签是纯组织手段：删标签只解除关联，**不影响**实体本身。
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
    scope: row.scope as TagScope,
    color: row.color as Tag['color'],
    createdAt: row.createdAt,
  };
}

/**
 * 列出某作用域的全部标签（含使用次数）。
 *
 * 用量只统计**本作用域**的关联（`listWithGlobalUsage(scope)`）：
 * 这个接口是标签选择器的字典，隔离后每个模块只看到自己的标签。
 *
 * @param scope 标签作用域
 * @returns 按使用次数倒序的标签列表
 */
export function listTags(scope: TagScope): TagWithUsage[] {
  return tagRepo.listWithGlobalUsage(scope).map((row) => ({
    ...toDto(row),
    usageCount: Number(row.usageCount),
  }));
}

/**
 * 创建标签。
 *
 * @param input 创建入参（含 scope）
 * @returns 新建的标签
 * @throws AppError(CONFLICT) 该作用域内同名标签已存在
 */
export function createTag(input: CreateTagInput): Tag {
  if (tagRepo.findByName(input.name, input.scope)) {
    throw errors.conflict(`标签「${input.name}」已存在`);
  }

  const now = Date.now();
  const row: tagRepo.TagRow = {
    id: ulid(now),
    name: input.name,
    scope: input.scope,
    // 未指定颜色时按名称哈希分配一个稳定预置色（见 core/tag/color）：
    // 落库而不是存 null，标签从诞生起就有确定的颜色
    color: input.color ?? pickTagColor(input.name),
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
 * @throws AppError(CONFLICT) 改名后与**同作用域**已有标签重名
 */
export function updateTag(id: string, input: UpdateTagInput): Tag {
  const existing = tagRepo.findById(id);
  if (!existing) throw errors.notFound('标签');

  if (input.name !== undefined && input.name !== existing.name) {
    // 行里的 scope 是宽泛的 string，收窄成 TagScope 再查重
    const duplicate = tagRepo.findByName(input.name, existing.scope as TagScope);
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
