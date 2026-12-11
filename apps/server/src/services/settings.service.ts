import { z } from 'zod';
import {
  ERROR_CODES,
  SettingsSchema,
  withSettingsDefaults,
  type Settings,
} from '@workbench/shared';
import { AppError } from '../lib/errors';
import * as settingsRepo from '../repositories/settings.repo';

/**
 * 配置中心服务。
 *
 * 关键设计：**对外只返回「合并默认值后的完整对象」**。
 * 这样前端不必到处写 `?? 默认值`，也不会出现「新版本新增了一个设置项，
 * 但老库里没有这一行」导致的 undefined 传播。
 */

/** 设置项键 → 对应的 Zod 字段 schema */
const SETTINGS_SHAPE = SettingsSchema.shape as Record<string, z.ZodTypeAny>;

/** 一次性入口迁移标记；落库后不再自动补新入口，用户可自由隐藏 */
const ENTRY_MIGRATION_KEYS = [
  'migration.entryVisibility.v1',
  'migration.entryVisibility.v2',
] as const;

/**
 * 读出全部设置，并补齐默认值。
 *
 * @returns 合并默认值后的完整设置对象
 */
export function getSettings(): Settings {
  const stored: Record<string, unknown> = {};

  for (const row of settingsRepo.readAll()) {
    try {
      stored[row.key] = JSON.parse(row.value) as unknown;
    } catch {
      // 单行 JSON 损坏不应让整个设置接口失败；忽略它即可回退到默认值。
      // 这类脏数据只可能来自手工改库，值得在日志里留痕（由调用方决定是否记录）。
    }
  }

  // Zod object 默认会 strip 未知键，因此历史遗留的废弃设置项不会导致解析失败
  const settings = withSettingsDefaults(stored);

  // 一次性入口迁移：首次升级时把新模块补进用户的偏好并落库。
  // 标记落库后，用户后续主动隐藏的入口不会再被当作「老数据」补回来。
  const flags: Record<string, unknown> = {};
  for (const key of ENTRY_MIGRATION_KEYS) {
    if (stored[key] !== true && settings[key]) flags[key] = true;
  }
  if (Object.keys(flags).length > 0) {
    settingsRepo.upsertMany(
      {
        ...flags,
        'dashboard.quickEntries': settings['dashboard.quickEntries'],
        'sidebar.navs': settings['sidebar.navs'],
      },
      Date.now(),
    );
  }

  return settings;
}

/**
 * 局部更新设置。
 *
 * 逐项按 SettingsSchema 校验 —— 未知键直接拒绝，非法值返回字段级错误。
 * 之所以不用「整对象解析」，是因为那样会让 PATCH 一个字段把其余字段写成默认值。
 *
 * @param input 请求体（应为 `{ 'appearance.theme': 'dark', ... }` 形态）
 * @returns 更新后的完整设置对象
 * @throws AppError(VALIDATION_FAILED) 当键名未知或值非法时抛出
 */
export function patchSettings(input: unknown): Settings {
  const parsedRecord = z.record(z.string(), z.unknown()).safeParse(input);
  if (!parsedRecord.success) {
    throw new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      '设置更新内容必须是「设置键 → 值」的对象',
      parsedRecord.error.issues,
    );
  }

  const entries = Object.entries(parsedRecord.data);
  if (entries.length === 0) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, '没有需要更新的设置项');
  }

  const validated: Record<string, unknown> = {};

  for (const [key, value] of entries) {
    const fieldSchema = SETTINGS_SHAPE[key];
    if (!fieldSchema) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, `未知的设置项：${key}`);
    }

    const parsed = fieldSchema.safeParse(value);
    if (!parsed.success) {
      throw new AppError(
        ERROR_CODES.VALIDATION_FAILED,
        `设置项 ${key} 的值不合法`,
        parsed.error.issues,
      );
    }
    validated[key] = parsed.data;
  }

  settingsRepo.upsertMany(validated, Date.now());
  return getSettings();
}

/**
 * 读取单个设置项（已合并默认值）。
 *
 * @param key 设置键（点号路径）
 * @returns 设置值
 */
export function getSetting<K extends keyof Settings>(key: K): Settings[K] {
  return getSettings()[key];
}
