import { normalizeUrl } from '@workbench/core';
import { PASSWORD_CATEGORIES, type PasswordCategory } from '@workbench/shared';
import type {
  CreatePasswordInput,
  PasswordEntry,
  PasswordListQuery,
  UpdatePasswordInput,
} from '@workbench/shared';
import { errors } from '../lib/errors';
import { ulid } from '../lib/ulid';
import * as passwordRepo from '../repositories/password.repo';

/**
 * 密码服务。
 *
 * 保持「本地库 + 默认隐藏」的边界：服务层存什么就返回什么，
 * 不做加密也不做遮蔽 —— 遮蔽是界面展示职责，放在服务端只会让复制与编辑更麻烦。
 */

/** 密码记录的内容字段（不含 id 与审计字段） */
interface PasswordFields {
  title: string;
  username: string;
  password: string;
  category: PasswordCategory;
  website: string;
  note: string;
}

/**
 * 行 → DTO。
 *
 * @param row 数据库行
 * @returns 对外记录
 */
function toDto(row: passwordRepo.PasswordRow): PasswordEntry {
  return {
    id: row.id,
    title: row.title,
    username: row.username,
    password: row.password,
    category: PASSWORD_CATEGORIES.includes(row.category as PasswordCategory)
      ? (row.category as PasswordCategory)
      : 'other',
    website: row.website,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * 规范化网址；空串合法，非空必须是 http(s) 地址。
 *
 * @param value 用户填写的网址
 * @returns 规范化后的网址
 */
function normalizeWebsite(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';

  const parsed = normalizeUrl(trimmed);
  if (!parsed.ok) throw errors.validation('网站地址不合法，需为 http(s) 地址');
  return parsed.value.url;
}

/**
 * 校验内容字段。
 *
 * @param fields 待校验字段
 */
function validateFields(fields: PasswordFields): void {
  if (!PASSWORD_CATEGORIES.includes(fields.category)) {
    throw errors.validation('密码分类不合法');
  }
  if (!fields.title.trim()) throw errors.validation('记录名不能为空');
  if (!fields.password) throw errors.validation('密码不能为空');
}

/**
 * 取一条记录，不存在则抛 404。
 *
 * @param id 记录 id
 * @returns 记录行
 */
function requireRow(id: string): passwordRepo.PasswordRow {
  const row = passwordRepo.findById(id);
  if (!row) throw errors.notFound('密码记录');
  return row;
}

/**
 * 新建密码记录。
 *
 * @param input 新建入参
 * @returns 新建后的记录
 */
export function create(input: CreatePasswordInput): PasswordEntry {
  const fields: PasswordFields = {
    title: input.title.trim(),
    username: (input.username ?? '').trim(),
    password: input.password,
    category: input.category ?? 'other',
    website: normalizeWebsite(input.website),
    note: (input.note ?? '').trim(),
  };
  validateFields(fields);

  const now = Date.now();
  const id = ulid();
  passwordRepo.create({ id, ...fields, createdAt: now, updatedAt: now });
  return toDto(requireRow(id));
}

/**
 * 按 id 取记录。
 *
 * @param id 记录 id
 * @returns 密码记录
 */
export function getById(id: string): PasswordEntry {
  return toDto(requireRow(id));
}

/**
 * 局部更新记录；未提交的字段保持原值。
 *
 * @param id 记录 id
 * @param input 更新入参
 * @returns 更新后的记录
 */
export function update(id: string, input: UpdatePasswordInput): PasswordEntry {
  const existing = requireRow(id);
  const fields: PasswordFields = {
    title: input.title?.trim() ?? existing.title,
    username: input.username?.trim() ?? existing.username,
    password: input.password ?? existing.password,
    category: input.category ?? (existing.category as PasswordCategory),
    website: input.website === undefined ? existing.website : normalizeWebsite(input.website),
    note: input.note?.trim() ?? existing.note,
  };
  validateFields(fields);

  passwordRepo.update({ ...fields, id, createdAt: existing.createdAt, updatedAt: Date.now() });
  return toDto(requireRow(id));
}

/**
 * 删除记录。
 *
 * @param id 记录 id
 */
export function remove(id: string): void {
  requireRow(id);
  passwordRepo.remove(id);
}

/**
 * 列表：按分类与关键词筛选。
 *
 * 关键词刻意**不搜 password 字段** —— 用户不会想用密码原文找记录，
 * 而把它纳入搜索会让「搜出一个陌生字符串」变成一次意外泄露。
 *
 * @param query 查询条件
 * @returns 筛选后的记录
 */
export function list(query: PasswordListQuery): PasswordEntry[] {
  const keyword = query.q?.trim().toLowerCase();

  return passwordRepo
    .list()
    .filter((row) => !query.category || row.category === query.category)
    .filter((row) => {
      if (!keyword) return true;
      return [row.title, row.username, row.website, row.note].some((value) =>
        value.toLowerCase().includes(keyword),
      );
    })
    .slice(0, query.limit)
    .map(toDto);
}
