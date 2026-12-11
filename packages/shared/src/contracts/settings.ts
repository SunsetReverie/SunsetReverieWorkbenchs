import { z } from 'zod';
import { RunningSession } from './pomodoro';
import {
  ACCENT_KEYS,
  DEFAULT_FONT,
  FONT_KEYS,
  GLASS_LEVELS,
  SIDEBAR_WIDTH,
  THEME_MODES,
} from '../constants/appearance';

/**
 * 设置项契约（配置中心）。
 *
 * 设置项**低频变更、键值结构、需跨端同步**，因此不建表，
 * 统一存进 settings 表的 KV 结构（key = 点号路径，value = JSON）。
 *
 * 关键约定：`GET /settings` 返回的是**合并默认值之后的完整对象** ——
 * 前端不必到处写 `?? 默认值`，也不会出现「某个新加的设置项在老库里缺失」。
 */
/**
 * 可选项常量（**契约与界面共用**）。
 *
 * 这些设置项在 schema 里是字面量联合（只能取枚举内的值），
 * 而界面要为它们渲染下拉选项。若两处各写一遍数字，迟早会出现
 * 「界面提供了契约不接受的值」—— 用户选中后只得到一句「保存失败」，
 * 而真正的原因（选项与约束不一致）在界面上完全看不出来。
 *
 * 因此值列表只在这里定义一次：schema 用 `z.literal(常量)`，
 * 界面直接遍历它生成选项。界面侧再用
 * `Record<(typeof X)[number], string>` 标注文案映射，
 * 这样**往这里新增一个值而不补文案会直接编译报错**。
 */
/** 自动锁定可选项（分钟）；0 = 从不 */
export const AUTO_LOCK_MINUTES = [0, 15, 60] as const;
/** 登录有效期可选项（天）；0 = 关闭浏览器即失效 */
export const SESSION_DAYS = [7, 30, 0] as const;
/** 待办提前提醒可选项（分钟）；0 = 不提前 */
export const AHEAD_MINUTES = [0, 10, 1440] as const;
/** 专注时长可选项（分钟） */
export const FOCUS_MINUTES = [25, 45, 60] as const;
/** 短休息可选项（分钟） */
export const SHORT_BREAK_MINUTES = [3, 5, 10, 15] as const;
/** 长休息可选项（分钟） */
export const LONG_BREAK_MINUTES = [10, 15, 20, 30] as const;

/** 默认上班时间（本地 24 小时制 HH:mm） */
export const DEFAULT_ONWORK_TIME = '09:00';
/** 默认下班时间（本地 24 小时制 HH:mm） */
export const DEFAULT_OFFWORK_TIME = '18:00';
/** 上下班时间格式：本地 HH:mm（00:00 ~ 23:59，小时必须补零） */
export const OFFWORK_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 星期键：与 Date.getDay() 一致，0 = 周日，6 = 周六 */
export const WORKDAY_KEYS = [0, 1, 2, 3, 4, 5, 6] as const;
export type WorkdayKey = (typeof WORKDAY_KEYS)[number];
/** 默认工作日：周一至周五 */
export const DEFAULT_WORKDAYS: WorkdayKey[] = [1, 2, 3, 4, 5];

/**
 * AI 供应商可选项（**契约与界面共用**）。
 *
 * 已知提供商的请求地址写死在服务端 `lib/ai/provider.ts` 的地址表里，
 * 这里只定义「有哪些可选」；`custom` 表示用户自填 OpenAI 兼容地址。
 * 界面据此渲染下拉框，并用 `Record<(typeof AI_PROVIDER_KEYS)[number], string>`
 * 标注文案 —— 新增一个值而不补文案会直接编译报错。
 */
export const AI_PROVIDER_KEYS = [
  'deepseek',
  'volcengine',
  'bailian',
  'qianfan',
  'hunyuan',
  'moonshot',
  'zhipu',
  'openai',
  'custom',
] as const;

/**
 * 已知供应商的默认接口地址（OpenAI 兼容端点）。
 *
 * **单一来源**：服务端用它解析实际请求地址，界面用它做占位提示 ——
 * 两处各写一份迟早漂移，「界面显示 A、请求发到 B」是最难排查的一类问题。
 *
 * ⚠️ 这只是**默认值**：档案里手动填写的地址会覆盖它（接口地址可能变更，
 * 必须允许用户调整）；但地址永远来自写死的表或本地设置库，
 * 请求体不能决定请求发往哪里（SSRF 防护，见服务端 provider.ts）。
 */
export const AI_PROVIDER_BASE_URLS: Record<
  Exclude<(typeof AI_PROVIDER_KEYS)[number], 'custom'>,
  string
> = {
  deepseek: 'https://api.deepseek.com',
  volcengine: 'https://ark.cn-beijing.volces.com/api/v3',
  bailian: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  qianfan: 'https://qianfan.baidubce.com/v2',
  hunyuan: 'https://api.hunyuan.cloud.tencent.com/v1',
  moonshot: 'https://api.moonshot.cn/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  openai: 'https://api.openai.com/v1',
};

/**
 * AI 供应商配置档案。
 *
 * 一份档案 = 一套「提供商 + 模型 + API Key」组合，可保存多份并在 AI 助手中切换。
 * Key 存进本地设置库（settings 表）而不是 .env —— 桌面端打包后没有可编辑的
 * .env，界面直配是唯一可行的路径；本应用是单用户本机服务，settings 接口
 * 有登录保护，Key 明文入库与界面可见是可接受的产品决策。
 */
export const AiProfileSchema = z.object({
  /** 档案 id（前端生成，ulid） */
  id: z.string().min(1).max(64),
  /** 显示名（如「DeepSeek 官方」「我的中转」） */
  name: z.string().min(1).max(50),
  /** 提供商：已知提供商走服务端写死的地址表；custom 用档案里的 baseUrl */
  provider: z.enum(AI_PROVIDER_KEYS),
  /**
   * 接口地址：留空用该供应商的默认地址（见 AI_PROVIDER_BASE_URLS）；
   * 填写则覆盖默认值（接口地址可能变更，需要允许手动调整）
   */
  baseUrl: z.string().max(500).default(''),
  /** 模型名 */
  model: z.string().min(1).max(100),
  /** API Key（明文存本地库，界面用密码框展示） */
  apiKey: z.string().max(200).default(''),
  /**
   * 向量模型（语义检索用，走同一供应商的 OpenAI 兼容 /embeddings 端点）。
   *
   * 留空表示该档案不做语义检索：检索回落纯关键词（FTS），其余功能不受影响。
   * 与对话模型分开配置 —— 两类模型的计费与可用性都不同。
   */
  embeddingModel: z.string().max(100).default(''),
});

/** AI 供应商配置档案 */
export type AiProfile = z.infer<typeof AiProfileSchema>;

/**
 * 仪表盘快捷入口可选项。
 *
 * 与上面几个常量同样的理由：schema 用 `z.enum` 据此校验，界面据此校验后渲染。
 * 两处各写一遍 key 列表，迟早出现「界面给了契约不接受的值」——
 * 用户保存后只得到一句「保存失败」，真正的原因在界面上完全看不出来。
 *
 * ⚠️ 这里**只列 key**：图标、颜色、跳转路由属于 UI 定义，留在前端常量里 ——
 * 它们改动不该触发数据迁移，存进设置的只有「显示哪些、什么顺序」。
 */
export const QUICK_ENTRY_KEYS = [
  'notes',
  'favorites',
  'files',
  'stats',
  'ai',
  'tools',
  'pomodoro',
  'mood',
  'schedule',
  'almanac',
  'password',
] as const;

/**
 * 侧边栏导航可选项。
 *
 * 与 QUICK_ENTRY_KEYS 同样的分工：这里只列 key（设置里存「显示哪些」的子集），
 * 图标、文案、路由是 UI 定义，放在 web 端 `constants/nav.ts` 的 NAV_SOURCE ——
 * 改界面不该触发数据迁移。
 *
 * ⚠️ 「设置」也在枚举里，但消费端（侧栏渲染）会**强制保留**它：
 * 它是设置页的唯一入口，被藏掉后用户将没有任何途径再打开这些开关。
 */
export const NAV_ENTRY_KEYS = [
  'dashboard',
  'dev-ui',
  'todos',
  'notes',
  'bookmarks',
  'files',
  'ai',
  'pomodoro',
  'mood',
  'schedule',
  'almanac',
  'password',
  'tools',
  'stats',
  'notifications',
  'settings',
] as const;

/**
 * 工具调用卡片的展示方式。
 *
 * - full：完整卡片（默认）
 * - compact：已结束的卡片折叠成一行摘要，点击展开
 * - hidden：只读卡片不显示（写操作确认卡片不受影响 —— 二次确认不能被藏起来）
 *
 * 与上面几个常量同样的理由：schema 用 `z.enum` 据此校验，界面下拉据此生成，
 * 两处同源才不会出现「界面给了契约不接受的值」这种保存失败。
 */
export const TOOL_CARD_DISPLAY_MODES = ['full', 'compact', 'hidden'] as const;

export const SettingsSchema = z.object({
  // ---- 外观 ----
  'appearance.theme': z.enum(THEME_MODES).default('auto'),
  'appearance.accent': z.enum(ACCENT_KEYS).default('aurora'),
  'appearance.glassLevel': z.enum(GLASS_LEVELS).default('standard'),
  'appearance.sidebarWidth': z
    .number()
    .int()
    .min(SIDEBAR_WIDTH.min)
    .max(SIDEBAR_WIDTH.max)
    .default(SIDEBAR_WIDTH.default),

  /**
   * 界面字体。默认沿用系统字体栈；切换后由 <html data-font> 驱动 CSS 变量，
   * 字体文件从 apps/web/public/fonts 提供（见 FONT_DESCRIPTORS）。
   */
  'appearance.fontFamily': z.enum(FONT_KEYS).default(DEFAULT_FONT),

  // ---- 账户与安全 ----
  'security.autoLockMinutes': z.literal(AUTO_LOCK_MINUTES).default(15),
  'security.sessionDays': z.literal(SESSION_DAYS).default(30),

  // ---- 通知 ----
  'notify.todoDue': z.boolean().default(true),
  'notify.aheadMinutes': z.literal(AHEAD_MINUTES).default(10),
  'notify.overdueDigest': z.boolean().default(true),
  'notify.pomodoroEnd': z.boolean().default(true),
  'notify.sound': z.boolean().default(false),

  // ---- AI 助手 ----
  /**
   * 供应商配置档案列表（多套「提供商 + 模型 + Key」组合）。
   *
   * ⚠️ 列表为空或 activeProfileId 无效时，服务端回落 .env 的 AI_* 配置 ——
   * 老用户升级后无感，.env 配置继续有效。
   */
  'ai.profiles': z.array(AiProfileSchema).max(10).default([]),
  /** 当前使用的档案 id；null 表示使用 .env 兜底配置 */
  'ai.activeProfileId': z.string().max(64).nullable().default(null),

  /**
   * @deprecated 多档案功能引入前的旧键，仅保留以兼容老库的读取与校验；
   * 界面已不再读写，实际生效的是 ai.profiles / ai.activeProfileId。
   */
  'ai.provider': z.enum(AI_PROVIDER_KEYS).default('deepseek'),
  /** @deprecated 同上 */
  'ai.model': z.string().min(1).max(100).default('deepseek-chat'),
  'ai.temperature': z.number().min(0).max(2).default(0.7),
  'ai.stream': z.boolean().default(true),
  'ai.webSearch': z.boolean().default(false),
  /** 对话中工具调用卡片的展示方式（只影响只读记录；写操作确认卡片始终完整显示） */
  'ai.toolCardDisplay': z.enum(TOOL_CARD_DISPLAY_MODES).default('full'),

  // ---- 番茄钟 ----
  'pomodoro.focusMinutes': z.literal(FOCUS_MINUTES).default(25),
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

  // ---- 仪表盘 ----
  /**
   * 上班时间（本地 HH:mm）：工作日中倒计时从「距上班」切到「距下班」的分界。
   *
   * 只存每天重复的时刻，不存绝对时间戳 —— 参照是「今天的这个点」。
   */
  'dashboard.onworkTime': z
    .string()
    .regex(OFFWORK_TIME_PATTERN, '上班时间需为 HH:mm')
    .default(DEFAULT_ONWORK_TIME),

  /**
   * 下班时间（本地 HH:mm）：仪表盘 Hero 区倒计时的目标时刻。
   *
   * 只存每天重复的时刻，不存绝对时间戳 —— 倒计时的参照是「今天的这个点」，
   * 存绝对时间反而第二天就失效。老库缺这个键时由默认值补齐，无需迁移。
   */
  'dashboard.offworkTime': z
    .string()
    .regex(OFFWORK_TIME_PATTERN, '下班时间需为 HH:mm')
    .default(DEFAULT_OFFWORK_TIME),

  /**
   * 显示倒计日的星期：存 0~6 的键（与 Date.getDay() 一致，0 = 周日）。
   *
   * 非工作日显示「休息日」；下班早于上班时按跨天计算。
   */
  'dashboard.workdays': z
    .array(z.number().int().min(0).max(6))
    .refine((keys) => new Set(keys).size === keys.length, { message: '工作日不能重复' })
    .default(() => [...DEFAULT_WORKDAYS]),

  /**
   * 快捷入口的显示与顺序：存 key 数组（全量入口的子集，顺序即展示顺序）。
   *
   * 为什么不存「图标 + 颜色 + 路由」的完整对象：那些是**界面定义**，
   * 改一次配色或换一个图标就要迁移所有人的数据。设置里只保留用户的
   * 选择与排序，界面渲染时再与本地的入口定义按 key 关联。
   *
   * 默认值是全量（老用户无感）；允许空数组（全部隐藏），界面显示空态。
   */
  'dashboard.quickEntries': z
    .array(z.enum(QUICK_ENTRY_KEYS))
    .refine((keys) => new Set(keys).size === keys.length, { message: '快捷入口不能重复' })
    .default([...QUICK_ENTRY_KEYS]),

  // ---- 侧边栏 ----
  /**
   * 侧栏显示的菜单：存 key 数组（全量菜单的子集）。
   *
   * 与 dashboard.quickEntries 同构：设置只存用户的「显示哪些」，
   * 图标文案路由在 web 端 NAV_SOURCE 里，按 key 关联渲染。
   * 默认值是全量（老用户无感）。
   *
   * ⚠️ 「设置」菜单在消费端强制保留 —— 它是设置页的唯一入口，
   * 被藏掉后用户将没有任何途径再打开这些开关（命令面板只做搜索）。
   */
  'sidebar.navs': z
    .array(z.enum(NAV_ENTRY_KEYS))
    .refine((keys) => new Set(keys).size === keys.length, { message: '侧栏菜单不能重复' })
    .default([...NAV_ENTRY_KEYS]),

  /**
   * 一次性入口迁移标记（内部设置，不在界面展示）。
   *
   * `dashboard.quickEntries` / `sidebar.navs` 存的是用户显式选择过的 key 数组，
   * 新增模块时不能无条件往里塞：用户后来主动隐藏也会被误判成「老数据」。
   * 这里用一个持久标记区分「首次升级」和「用户已确认过的选择」。
   */
  'migration.entryVisibility.v1': z.boolean().default(false),
  /** v1 之后新增的入口（当前为密码管理器），单独一个标记避免重复迁移 */
  'migration.entryVisibility.v2': z.boolean().default(false),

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
 * 一次性入口迁移表。
 *
 * 每个阶段一个标记：v1 已落库的老用户不会因为 v2 的加入而漏掉新入口，
 * 也不会把用户后来主动隐藏的入口反复补回来。
 */
const ENTRY_MIGRATIONS = [
  { flag: 'migration.entryVisibility.v1', keys: ['almanac'] },
  { flag: 'migration.entryVisibility.v2', keys: ['password'] },
] as const;

function withEntries(keys: readonly string[], additions: readonly string[]): string[] {
  return [...new Set([...keys, ...additions])];
}

/**
 * 用默认值填充缺失的设置项，并执行一次性入口迁移。
 *
 * @param stored 从数据库读出的键值对（可能缺项，或含已废弃的旧键）
 * @returns 合并默认值后的完整设置对象
 */
export function withSettingsDefaults(stored: Record<string, unknown>): Settings {
  let settings = SettingsSchema.parse({ ...stored });

  for (const migration of ENTRY_MIGRATIONS) {
    if (settings[migration.flag]) continue;
    settings = SettingsSchema.parse({
      ...settings,
      'dashboard.quickEntries': withEntries(settings['dashboard.quickEntries'], migration.keys),
      'sidebar.navs': withEntries(settings['sidebar.navs'], migration.keys),
      [migration.flag]: true,
    });
  }

  return settings;
}
