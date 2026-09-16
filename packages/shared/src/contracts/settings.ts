import { z } from 'zod';
import { RunningSession } from './pomodoro';
import { ACCENT_KEYS, GLASS_LEVELS, THEME_MODES } from '../constants/appearance';

/**
 * 设置项契约（配置中心）。
 *
 * 设置项**低频变更、键值结构、需跨端同步**，因此不建表，
 * 统一存进 settings 表的 KV 结构（key = 点号路径，value = JSON）。
 *
 * 关键约定：`GET /settings` 返回的是**合并默认值之后的完整对象** ——
 * 前端不必到处写 `?? 默认值`，也不会出现「某个新加的设置项在老库里缺失」。
 */
export const SettingsSchema = z.object({
  // ---- 外观 ----
  'appearance.theme': z.enum(THEME_MODES).default('auto'),
  'appearance.accent': z.enum(ACCENT_KEYS).default('aurora'),
  'appearance.glassLevel': z.enum(GLASS_LEVELS).default('standard'),
  'appearance.sidebarWidth': z.number().int().min(180).max(360).default(236),

  // ---- 账户与安全 ----
  'security.autoLockMinutes': z.union([z.literal(0), z.literal(15), z.literal(60)]).default(15),
  'security.sessionDays': z.union([z.literal(7), z.literal(30), z.literal(0)]).default(30),

  // ---- 通知 ----
  'notify.todoDue': z.boolean().default(true),
  'notify.aheadMinutes': z.union([z.literal(0), z.literal(10), z.literal(1440)]).default(10),
  'notify.overdueDigest': z.boolean().default(true),
  'notify.pomodoroEnd': z.boolean().default(true),
  'notify.sound': z.boolean().default(false),

  // ---- AI 助手（Key 不入库，只存服务端 .env）----
  'ai.provider': z.enum(['deepseek', 'openai', 'custom']).default('deepseek'),
  'ai.model': z.string().min(1).max(100).default('deepseek-chat'),
  'ai.temperature': z.number().min(0).max(2).default(0.7),
  'ai.stream': z.boolean().default(true),
  'ai.webSearch': z.boolean().default(false),

  // ---- 番茄钟 ----
  'pomodoro.focusMinutes': z.union([z.literal(25), z.literal(45), z.literal(60)]).default(25),
  'pomodoro.shortBreakMinutes': z.number().int().min(1).max(30).default(5),
  'pomodoro.longBreakMinutes': z.number().int().min(1).max(60).default(15),
  'pomodoro.roundsPerCycle': z.number().int().min(2).max(8).default(4),
  'pomodoro.autoNext': z.boolean().default(true),

  /**
   * 正在进行的计时状态（刷新后可接上）。
   *
   * 放在设置里而不是单独建表：它是**设备级的瞬时状态**，
   * 不是业务数据 —— 不需要历史、不需要查询、不需要外键。
   * 生命周期也正好吻合：换一次设置就顺带保住了。
   *
   * ⚠️ 只在**状态切换时**写入（开始 / 暂停 / 继续 / 结束），不是每秒写一次。
   * 每秒持久化会把设置接口变成高频写入，而且毫无必要 ——
   * 剩余时间由「开始时刻 + 暂停时长」现算，见 core 的 pomodoro/timer.ts。
   */
  'pomodoro.runningSession': RunningSession.nullable().default(null),

  // ---- 数据与备份 ----
  'backup.autoEnabled': z.boolean().default(true),
  'backup.frequency': z.enum(['daily', 'weekly']).default('daily'),
  'backup.keepCount': z.number().int().min(1).max(30).default(10),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** 设置项的 key 字面量联合类型 */
export type SettingsKey = keyof Settings;

/** 全部设置项 key（用于遍历与校验） */
export const SETTINGS_KEYS = Object.keys(SettingsSchema.shape) as SettingsKey[];

/**
 * 局部更新设置的入参：所有字段可选，且**不做默认值填充**。
 *
 * 注意这里用 `.partial()` 得到的是「可选」而非「带默认值」——
 * 否则 PATCH 一个字段会把其余字段全部写成默认值。
 */
export const PatchSettingsInput = z
  .object(
    Object.fromEntries(
      Object.entries(SettingsSchema.shape).map(([key, schema]) => [
        key,
        (schema as z.ZodTypeAny).optional(),
      ]),
    ) as Record<SettingsKey, z.ZodOptional<z.ZodTypeAny>>,
  )
  .partial();
export type PatchSettingsInput = z.infer<typeof PatchSettingsInput>;

/**
 * 用默认值填充缺失的设置项。
 *
 * @param stored 从数据库读出的键值对（可能缺项，或含已废弃的旧键）
 * @returns 合并默认值后的完整设置对象
 */
export function withSettingsDefaults(stored: Record<string, unknown>): Settings {
  return SettingsSchema.parse({ ...stored });
}
