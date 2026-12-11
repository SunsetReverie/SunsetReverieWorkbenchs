<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { formatBytes, formatRelativeTime } from '@workbench/core';
import {
  ACCENT_DESCRIPTORS,
  AHEAD_MINUTES,
  AI_PROVIDER_BASE_URLS,
  APP_VERSION,
  AUTO_LOCK_MINUTES,
  DEFAULT_OFFWORK_TIME,
  DEFAULT_ONWORK_TIME,
  DEFAULT_WORKDAYS,
  FOCUS_MINUTES,
  FONT_DESCRIPTORS,
  GLASS_DESCRIPTORS,
  LATEST_RELEASE_API,
  LONG_BREAK_MINUTES,
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_LABELS,
  NAV_ENTRY_KEYS,
  SESSION_DAYS,
  SHORT_BREAK_MINUTES,
  SIDEBAR_WIDTH,
  TOOL_CARD_DISPLAY_MODES,
  isNewerVersion,
  releaseUrlForTag,
  type AccentKey,
  type AiMemory,
  type AiProfile,
  type FontKey,
  type ThemeMode,
} from '@workbench/shared';
import type { BackupEntry, ResetDataResult, SystemInfo } from '@workbench/shared';
import {
  WbAvatar,
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbSelect,
  WbSwitch,
  WbTag,
  WbTooltip,
  confirmDialog,
  toast,
  useThemeStore,
} from '@workbench/ui';
import AppLogo from '../components/AppLogo.vue';
import OffworkSettingsModal from '../components/OffworkSettingsModal.vue';
import { api } from '../api/client';
import { NAV_SOURCE, type NavEntryKey } from '../constants/nav';
import { useAuthedImage } from '../lib/authed-image';
import { useSettingsStore } from '../stores/settings';
import { useAiStore } from '../stores/ai';
import { useAuthStore } from '../stores/auth';
import SettingRow from '../components/SettingRow.vue';

const route = useRoute();
const router = useRouter();
const settings = useSettingsStore();
const ai = useAiStore();
const theme = useThemeStore();
const auth = useAuthStore();

/* ==================== 版本更新 ==================== */

type UpdateStatus = 'idle' | 'checking' | 'available' | 'current' | 'error';

const updateStatus = ref<UpdateStatus>('idle');
const latestTag = ref('');
const latestUrl = ref('');
const updateError = ref('');
let updateChecked = false;

/**
 * 检查 GitHub 上的最新 Release。
 *
 * 进入「关于」面板时才请求一次：公开 API 有频率限制，没必要每次打开设置都打。
 * 失败只影响这一块提示，不弹 toast 打断用户。
 */
async function checkUpdate(force = false): Promise<void> {
  if (updateChecked && !force) return;
  updateChecked = true;
  updateStatus.value = 'checking';

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (response.status === 404) {
      updateStatus.value = 'current';
      return;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const release = (await response.json()) as { tag_name?: unknown; name?: unknown };
    const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
    const url = releaseUrlForTag(tag);
    if (!tag || !url) throw new Error('Release 信息不合法');

    latestTag.value = tag;
    latestUrl.value = url;
    updateStatus.value = isNewerVersion(tag, APP_VERSION) ? 'available' : 'current';
  } catch (error) {
    updateError.value = error instanceof Error ? error.message : '检查更新失败';
    updateStatus.value = 'error';
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * 头像地址（经鉴权处理；桌面端的 `<img>` 带不了 token，见 `lib/authed-image.ts`）。
 * 预览区与列表两处共用同一次加载。
 */
const avatarSrc = useAuthedImage(computed(() => auth.user?.avatarUrl ?? null));

/* ==================== 面板导航 ==================== */

/** 面板定义 */
const PANELS = [
  { key: 'profile', label: '个人信息', icon: 'user' },
  { key: 'appearance', label: '外观', icon: 'palette' },
  { key: 'security', label: '账户与安全', icon: 'lock' },
  { key: 'pomodoro', label: '番茄钟', icon: 'timer' },
  { key: 'offwork', label: '下班倒计时', icon: 'clock' },
  { key: 'ai', label: 'AI 助手', icon: 'ai' },
  { key: 'notify', label: '通知', icon: 'bell' },
  { key: 'data', label: '数据与备份', icon: 'folder' },
  { key: 'about', label: '关于', icon: 'info' },
] as const;

type PanelKey = (typeof PANELS)[number]['key'];

/**
 * 当前面板。
 *
 * 支持用 `?panel=ai` 直接定位到某一组：别的地方（如 AI 对话报
 * 「未配置 Key」时）需要在提示里给一个**可点的下一步**，
 * 而只跳转到设置页首页会让人再找一遍。参数非法时退回默认分组，
 * 不报错 —— 一个拼错的 query 不该让整页打不开。
 */
const active = ref<PanelKey>(
  PANELS.some((panel) => panel.key === String(route.query.panel ?? ''))
    ? (route.query.panel as PanelKey)
    : 'appearance',
);

/* ==================== 个人信息 ==================== */

/** 昵称草稿（进入面板时从当前用户同步，保存时才写后端） */
const profileName = ref('');
/** 头像字符草稿 */
const profileAvatar = ref('');
/** 保存中 */
const profileSaving = ref(false);

/** 把当前用户信息同步进表单草稿 */
function syncProfileDraft(): void {
  profileName.value = auth.user?.displayName ?? '';
  profileAvatar.value = auth.user?.avatarText ?? '';
}

// 每次进入面板都重新同步：别处（如 Header 菜单）改完跳过来时看到的是最新值。
// immediate：直接用 ?panel=profile 打开时 active 不变化，必须首趟就同步。
watch(
  active,
  (panel) => {
    if (panel === 'profile') syncProfileDraft();
    if (panel === 'about') void checkUpdate();
  },
  { immediate: true },
);

/** 头像预览用的字符：草稿为空时回退当前值，再回退占位符 */
const avatarPreview = computed(
  () => Array.from(profileAvatar.value.trim())[0] ?? auth.user?.avatarText ?? 'X',
);

/* ---- 图片头像 ---- */

/** 头像上传/移除进行中（预览按钮与操作按钮共用，避免并发操作） */
const avatarBusy = ref(false);
/** 隐藏的文件选择框（样式交给头像预览按钮，这里只负责选文件） */
const avatarFileInput = ref<HTMLInputElement | null>(null);
/** 当前是否已设置图片头像 */
const hasAvatarImage = computed(() => Boolean(auth.user?.avatarUrl));

/** 文件选择框接受的类型（与后端白名单一致，不含 svg —— 它可内嵌脚本） */
const AVATAR_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';
/** 头像大小上限：2 MB（与后端一致，前端提前拦截省一次往返） */
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

/** 打开文件选择框 */
function pickAvatar(): void {
  avatarFileInput.value?.click();
}

/**
 * 处理选择的头像文件：先做类型/大小校验，通过后上传（上传即生效）。
 *
 * @param event input 的 change 事件
 */
async function onAvatarFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  // 选完立刻清空 value：否则第二次选同一个文件不会触发 change
  input.value = '';
  if (!file) return;

  if (!AVATAR_ACCEPT.split(',').includes(file.type)) {
    toast.error('头像仅支持 PNG / JPG / GIF / WebP');
    return;
  }
  if (file.size > AVATAR_MAX_BYTES) {
    toast.error('头像不能超过 2 MB');
    return;
  }

  avatarBusy.value = true;
  try {
    await auth.uploadAvatar(file);
    toast.success('头像已更新');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '头像上传失败');
  } finally {
    avatarBusy.value = false;
  }
}

/** 移除图片头像，回退到字符头像（可随时重新上传，无需确认） */
async function removeAvatarImage(): Promise<void> {
  avatarBusy.value = true;
  try {
    await auth.removeAvatar();
    toast.success('已移除图片头像');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '移除失败');
  } finally {
    avatarBusy.value = false;
  }
}

/** 保存个人信息（命名避开 AI 面板的 saveProfile） */
async function saveProfileInfo(): Promise<void> {
  const displayName = profileName.value.trim();
  const avatarText = profileAvatar.value.trim();
  if (!displayName) {
    toast.error('昵称不能为空');
    return;
  }
  if (Array.from(avatarText).length !== 1) {
    toast.error('头像只能是 1 个字符');
    return;
  }

  profileSaving.value = true;
  try {
    await auth.updateProfile({ displayName, avatarText });
    toast.success('个人信息已更新');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存失败');
  } finally {
    profileSaving.value = false;
  }
}

/* ==================== 主题 ==================== */

/** 主题模式选项 */
const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'auto', label: '跟随系统' },
];

/** 字体选项（key 与文案都来自契约常量） */
const FONT_OPTIONS = FONT_DESCRIPTORS.map((item) => ({ value: item.key, label: item.label }));
const FONT_HINT = computed(
  () => FONT_DESCRIPTORS.find((item) => item.key === theme.font)?.desc ?? '',
);

/** 自动锁定文案（键取自契约常量，漏一个值会直接编译报错） */
const AUTO_LOCK_LABELS: Record<(typeof AUTO_LOCK_MINUTES)[number], string> = {
  0: '永不',
  15: '15 分钟',
  60: '1 小时',
};

/** 登录有效期文案（0 = 永久：后端按 365 天签发，见 auth.service 的 ttlDays） */
const SESSION_DAYS_LABELS: Record<(typeof SESSION_DAYS)[number], string> = {
  0: '永久',
  7: '7 天',
  30: '30 天',
};

/** 备份频率（契约枚举 `backup.frequency`：daily / weekly） */
const BACKUP_FREQUENCIES = [
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
] as const;

/**
 * 保留份数可选项（契约 `backup.keepCount`：3~30）。
 *
 * WbSelect 的值是字符串，这里统一转好，写回时再 Number()。
 */
const KEEP_COUNT_OPTIONS = [3, 5, 10, 20, 30].map((count) => ({
  value: String(count),
  label: `${count} 份`,
}));

/** 提前提醒文案 */
const AHEAD_LABELS: Record<(typeof AHEAD_MINUTES)[number], string> = {
  0: '不提前',
  10: '10 分钟前',
  1440: '1 天前',
};

/** 专注时长文案 */
const FOCUS_LABELS: Record<(typeof FOCUS_MINUTES)[number], string> = {
  25: '25 分钟',
  45: '45 分钟',
  60: '60 分钟',
};

/** 短休息文案 */
const SHORT_BREAK_LABELS: Record<(typeof SHORT_BREAK_MINUTES)[number], string> = {
  3: '3 分钟',
  5: '5 分钟',
  10: '10 分钟',
  15: '15 分钟',
};

/** 长休息文案 */
const LONG_BREAK_LABELS: Record<(typeof LONG_BREAK_MINUTES)[number], string> = {
  10: '10 分钟',
  15: '15 分钟',
  20: '20 分钟',
  30: '30 分钟',
};

/**
 * 把「数字枚举 + 文案表」转成 WbSelect 的选项。
 *
 * WbSelect 的值是字符串（沿用 HTML select 的约定），写回时再 Number()。
 * 枚举与文案表都来自契约常量，编译期保证一一对应。
 */
function numOptions<K extends number>(
  values: readonly K[],
  labels: Record<K, string>,
): Array<{ value: string; label: string }> {
  return values.map((value) => ({ value: String(value), label: labels[value] }));
}

/** 专注时长选项 */
const FOCUS_SELECT_OPTIONS = numOptions(FOCUS_MINUTES, FOCUS_LABELS);
/** 短休息时长选项 */
const SHORT_BREAK_SELECT_OPTIONS = numOptions(SHORT_BREAK_MINUTES, SHORT_BREAK_LABELS);
/** 长休息时长选项 */
const LONG_BREAK_SELECT_OPTIONS = numOptions(LONG_BREAK_MINUTES, LONG_BREAK_LABELS);
/** 提前提醒选项 */
const AHEAD_SELECT_OPTIONS = numOptions(AHEAD_MINUTES, AHEAD_LABELS);
/** 每轮番茄数选项（契约未导出枚举，与原模板内联数组保持一致） */
const ROUNDS_SELECT_OPTIONS = [2, 3, 4, 5, 6, 8].map((count) => ({
  value: String(count),
  label: `${count} 个`,
}));

// ==================== 设置读写 ====================

/** 是否正在保存某个设置项 */
const saving = ref(false);

/**
 * 写入一个设置项。
 *
 * @param key 设置项键
 * @param value 值
 */
async function write(key: string, value: unknown): Promise<void> {
  saving.value = true;
  const done = await settings.setKeys({ [key]: value });
  saving.value = false;

  if (!done) toast.error(`保存失败：${settings.lastError ?? '未知原因'}`);
}

/**
 * 写入设置项并刷新系统信息。
 *
 * 用于会影响「下次自动备份」时间的项：不刷新的话，
 * 用户刚把频率从每周改成每天，界面还显示着旧的下次执行时间。
 *
 * @param key 设置项键
 * @param value 值
 */
async function writeAndRefresh(key: string, value: unknown): Promise<void> {
  await write(key, value);
  await loadSystem();
}

/**
 * 取某个设置项的当前值。
 *
 * @param key 设置项键
 * @param fallback 兜底值
 * @returns 值
 */
function valueOf<T>(key: string, fallback: T): T {
  const raw = (settings.data as Record<string, unknown> | null)?.[key];
  return (raw ?? fallback) as T;
}

/** 下班倒计时配置弹窗（仪表盘胶囊与本页共用） */
const offworkModalOpen = ref(false);
const WEEKDAY_SHORT = ['日', '一', '二', '三', '四', '五', '六'] as const;

const offworkSummary = computed(() => {
  const start = valueOf('dashboard.onworkTime', DEFAULT_ONWORK_TIME);
  const end = valueOf('dashboard.offworkTime', DEFAULT_OFFWORK_TIME);
  const days = valueOf('dashboard.workdays', DEFAULT_WORKDAYS);
  return {
    start,
    end,
    dayText: days.length ? days.map((day) => `周${WEEKDAY_SHORT[day]}`).join('、') : '未选择工作日',
    crossDay: end <= start,
  };
});

/* ==================== 侧边栏菜单 ==================== */

/**
 * 某菜单当前是否显示在侧栏（设置 › 外观 › 侧边栏菜单）。
 *
 * 偏好尚未从服务端加载时按全量回答 —— 开关列表先空一片再补齐会闪一下。
 */
function navVisible(key: NavEntryKey): boolean {
  const visible = settings.data?.['sidebar.navs'];
  return !visible || visible.includes(key);
}

/**
 * 切换一个菜单的显隐。
 *
 * 基于当前值**全量重算**再写入，而不是在原数组上增删后写回：
 * 偏好里缺项时（老库、降级版本），增删会把缺失的 key 永久丢在默认之外 ——
 * 全量重算则天然把它们补回来。
 */
async function toggleNav(key: NavEntryKey): Promise<void> {
  const current = settings.data?.['sidebar.navs'] ?? [...NAV_ENTRY_KEYS];
  const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
  await write('sidebar.navs', next);
}

/* ==================== AI 供应商档案 ==================== */

/** 工具调用卡片展示方式的文案（key 与契约 TOOL_CARD_DISPLAY_MODES 一一对应） */
const TOOL_CARD_DISPLAY_LABELS: Record<(typeof TOOL_CARD_DISPLAY_MODES)[number], string> = {
  full: '完整卡片',
  compact: '折叠为一行',
  hidden: '隐藏只读记录',
};

/** 下拉选项（从契约常量生成，保证界面给的值契约一定接受） */
const TOOL_CARD_DISPLAY_OPTIONS = TOOL_CARD_DISPLAY_MODES.map((mode) => ({
  value: mode,
  label: TOOL_CARD_DISPLAY_LABELS[mode],
}));

/** 提供商选项（与契约里的枚举保持一致） */
const AI_PROVIDER_OPTIONS: Array<{ value: AiProfile['provider']; label: string }> = [
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'volcengine', label: '火山引擎（豆包 / Coding Plan）' },
  { value: 'bailian', label: '阿里云百炼' },
  { value: 'qianfan', label: '百度千帆' },
  { value: 'hunyuan', label: '腾讯云混元' },
  { value: 'moonshot', label: 'Kimi（月之暗面）' },
  { value: 'zhipu', label: '智谱 GLM' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'custom', label: '自定义（OpenAI 兼容）' },
];

/** 提供商徽标文案 */
const AI_PROVIDER_LABELS: Record<AiProfile['provider'], string> = {
  deepseek: 'DeepSeek',
  volcengine: '火山引擎',
  bailian: '阿里云百炼',
  qianfan: '百度千帆',
  hunyuan: '腾讯云混元',
  moonshot: 'Kimi',
  zhipu: '智谱 GLM',
  openai: 'OpenAI',
  custom: '自定义',
};

/** 各提供商的模型名填写提示（placeholder 用，仅示例不参与校验） */
const AI_PROVIDER_MODEL_HINTS: Record<AiProfile['provider'], string> = {
  deepseek: '如：deepseek-chat',
  volcengine: '如：doubao-seed-1-6 或方舟接入点 ID',
  bailian: '如：qwen-plus',
  qianfan: '如：ernie-4.5-turbo-128k',
  hunyuan: '如：hunyuan-turbos-latest',
  moonshot: '如：kimi-k2-0905-preview',
  zhipu: '如：glm-4.6',
  openai: '如：gpt-4o-mini',
  custom: '如：deepseek-chat / gpt-4o-mini',
};

/** 当前所选提供商对应的模型名提示 */
const modelPlaceholder = computed(() => AI_PROVIDER_MODEL_HINTS[profileDraft.value.provider]);

/** 模型列表（「获取模型」从接口拉取的结果） */
const modelOptions = ref<string[]>([]);

/** 是否正在拉取模型列表 */
const fetchingModels = ref(false);

/** 模型字段的形态：manual 手动输入 / list 从拉取的列表中选择 */
const modelMode = ref<'manual' | 'list'>('manual');

/** 当前所选供应商的默认接口地址（custom 无默认，必须手填） */
const providerDefaultBaseUrl = computed(() =>
  profileDraft.value.provider === 'custom'
    ? ''
    : AI_PROVIDER_BASE_URLS[profileDraft.value.provider],
);

/** 接口地址输入框的占位提示：展示默认地址，用户可直接覆盖 */
const baseUrlPlaceholder = computed(() =>
  providerDefaultBaseUrl.value
    ? `默认：${providerDefaultBaseUrl.value}`
    : 'https://your-proxy.example.com/v1',
);

/**
 * 模型下拉选项。
 *
 * 当前手动填写的模型名若不在拉取结果里（比如接口没返回它），
 * 会附加到列表头部 —— 否则切到「从列表选择」后它就"消失"了，
 * 用户会以为自己的填写被弄丢了。
 */
const modelSelectOptions = computed(() => {
  const current = profileDraft.value.model.trim();
  const values =
    current && !modelOptions.value.includes(current)
      ? [current, ...modelOptions.value]
      : modelOptions.value;
  return values.map((id) => ({ value: id, label: id }));
});

/**
 * 提供商下拉选中（WbSelect 抛 string，这里收窄回契约枚举）。
 *
 * @param value 选中的提供商 key
 */
function onProviderChange(value: string): void {
  profileDraft.value.provider = value as AiProfile['provider'];
}

/**
 * 拉取当前供应商的模型列表（走服务端代理，Key 不出后端）。
 *
 * 成功后切换到「从列表选择」；失败以 toast 提示，不打断手动填写。
 *
 * @throws 不抛异常：失败以 toast 提示
 */
async function fetchModelList(): Promise<void> {
  const draft = profileDraft.value;
  if (draft.apiKey.trim() === '') {
    toast.error('请先填写 API Key 再获取模型');
    return;
  }
  if (draft.provider === 'custom' && !/^https?:\/\//.test(draft.baseUrl.trim())) {
    toast.error('自定义提供商需要先填写 http(s) 开头的接口地址');
    return;
  }

  fetchingModels.value = true;
  try {
    const { models } = await api.post<{ models: string[] }>('/ai/models', {
      provider: draft.provider,
      baseUrl: draft.baseUrl.trim(),
      apiKey: draft.apiKey.trim(),
    });
    if (models.length === 0) {
      toast.error('该接口地址没有返回任何模型，请检查地址或手动填写');
      return;
    }
    modelOptions.value = models;
    modelMode.value = 'list';
    toast.success(`已获取 ${models.length} 个模型`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '获取模型失败');
  } finally {
    fetchingModels.value = false;
  }
}

/** 档案编辑弹窗可见性 */
const profileModalOpen = ref(false);

/** 正在编辑的档案 id；null 表示新增 */
const editingProfileId = ref<string | null>(null);

/** 档案表单草稿 */
const profileDraft = ref<{
  name: string;
  provider: AiProfile['provider'];
  baseUrl: string;
  model: string;
  apiKey: string;
  embeddingModel: string;
}>({ name: '', provider: 'deepseek', baseUrl: '', model: '', apiKey: '', embeddingModel: '' });

/** 是否正在保存档案 */
const savingProfile = ref(false);

// 切换供应商时：跟随清空「还是上一个供应商默认地址」的地址（用户手填的保留）；
// 模型列表与供应商绑定，一并作废。
// ⚠️ 必须放在 profileDraft 声明之后：watch 注册时会**同步执行一次 getter**
// 记录旧值，放在声明前会触发 TDZ（Cannot access before initialization）
watch(
  () => profileDraft.value.provider,
  (_next, prev) => {
    const draft = profileDraft.value;
    const prevDefault = prev && prev !== 'custom' ? AI_PROVIDER_BASE_URLS[prev] : undefined;
    if (draft.baseUrl === '' || draft.baseUrl === prevDefault) draft.baseUrl = '';
    modelOptions.value = [];
    modelMode.value = 'manual';
  },
);

/** 档案列表（设置里存的全量） */
const aiProfiles = computed(() => valueOf<AiProfile[]>('ai.profiles', []));

/** 当前使用的档案 id */
const activeProfileId = computed(() => valueOf<string | null>('ai.activeProfileId', null));

/** 打开新增弹窗 */
function openCreateProfile(): void {
  editingProfileId.value = null;
  profileDraft.value = {
    name: '',
    provider: 'deepseek',
    baseUrl: '',
    model: '',
    apiKey: '',
    embeddingModel: '',
  };
  modelOptions.value = [];
  modelMode.value = 'manual';
  profileModalOpen.value = true;
}

/**
 * 打开编辑弹窗。
 *
 * @param profile 要编辑的档案
 */
function openEditProfile(profile: AiProfile): void {
  editingProfileId.value = profile.id;
  profileDraft.value = { ...profile, embeddingModel: profile.embeddingModel ?? '' };
  modelOptions.value = [];
  modelMode.value = 'manual';
  profileModalOpen.value = true;
}

/**
 * 保存档案（新增或更新）。
 *
 * 必填项与自定义地址格式在本地先校验，通过后整体写回 ai.profiles。
 *
 * @throws 不抛异常：失败以 toast 提示
 */
async function saveProfile(): Promise<void> {
  const draft = profileDraft.value;
  const name = draft.name.trim();
  const model = draft.model.trim();
  const baseUrl = draft.baseUrl.trim();
  const apiKey = draft.apiKey.trim();

  if (!name) {
    toast.error('请填写配置名称');
    return;
  }
  if (!model) {
    toast.error('请填写模型名');
    return;
  }
  if (draft.provider === 'custom' && !baseUrl) {
    toast.error('自定义提供商需要填写 http(s) 开头的接口地址');
    return;
  }
  // 已知供应商允许留空走默认地址；但只要填了就必须是合法的 http(s) 地址
  if (baseUrl && !/^https?:\/\//.test(baseUrl)) {
    toast.error('接口地址需要以 http(s) 开头');
    return;
  }

  const next: AiProfile[] = [...aiProfiles.value];
  if (editingProfileId.value) {
    const index = next.findIndex((item) => item.id === editingProfileId.value);
    if (index >= 0) {
      next[index] = {
        id: editingProfileId.value,
        name,
        provider: draft.provider,
        baseUrl,
        model,
        apiKey,
        embeddingModel: draft.embeddingModel.trim(),
      };
    }
  } else {
    next.push({
      id: crypto.randomUUID(),
      name,
      provider: draft.provider,
      baseUrl,
      model,
      apiKey,
      embeddingModel: draft.embeddingModel.trim(),
    });
  }

  savingProfile.value = true;
  // 第一份档案自动设为当前使用；已有当前档案时保持用户的选择
  const nextActive = activeProfileId.value ?? next.at(-1)?.id ?? null;
  const done = await settings.setKeys({
    'ai.profiles': next,
    ...(nextActive ? { 'ai.activeProfileId': nextActive } : {}),
  });
  savingProfile.value = false;

  if (!done) {
    toast.error(`保存失败：${settings.lastError ?? '未知原因'}`);
    return;
  }
  profileModalOpen.value = false;
  toast.success('已保存');
}

/**
 * 删除档案；删除的是当前使用的档案时，自动切到剩余的第一份（没有则回落 .env）。
 *
 * @param id 档案 id
 * @throws 不抛异常：失败以 toast 提示
 */
async function removeProfile(id: string): Promise<void> {
  const target = aiProfiles.value.find((item) => item.id === id);
  const confirmed = await confirmDialog({
    title: '删除这个配置？',
    description: `「${target?.name ?? id}」会被移除，删除后无法恢复。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  const next = aiProfiles.value.filter((item) => item.id !== id);
  const nextActive = activeProfileId.value === id ? (next[0]?.id ?? null) : activeProfileId.value;

  const done = await settings.setKeys({ 'ai.profiles': next, 'ai.activeProfileId': nextActive });
  if (!done) {
    toast.error(`删除失败：${settings.lastError ?? '未知原因'}`);
    return;
  }
  toast.success('已删除');
}

/**
 * 设为当前使用的配置（AI 助手立即按这份配置发请求）。
 *
 * @param id 档案 id
 * @throws 不抛异常：失败以 toast 提示
 */
async function activateProfile(id: string): Promise<void> {
  const done = await settings.setKeys({ 'ai.activeProfileId': id });
  if (!done) {
    toast.error(`切换失败：${settings.lastError ?? '未知原因'}`);
    return;
  }
  toast.success('已切换');
}

/* ==================== AI 记忆 ==================== */

/**
 * AI 记忆管理：AI 助手长期记住的用户偏好、项目背景与约定。
 *
 * 模型在对话里也能经 save_memory / delete_memory 维护（走二次确认），
 * 这里是同一份数据的手动管理入口 —— 用户必须能看见并删掉 AI「记住」的一切。
 */

/** 记忆列表 */
const memories = ref<AiMemory[]>([]);

/** 是否正在加载记忆 */
const loadingMemories = ref(false);

/** 新记忆草稿 */
const memoryDraft = ref<{ content: string; category: AiMemory['category'] }>({
  content: '',
  category: 'general',
});

/** 是否正在保存记忆 */
const savingMemory = ref(false);

/** 记忆分类下拉选项 */
const memoryCategoryOptions = MEMORY_CATEGORIES.map((key) => ({
  value: key,
  label: MEMORY_CATEGORY_LABELS[key],
}));

/**
 * 加载记忆列表。
 *
 * @throws 不抛异常：失败保持空列表（记忆区块是增强信息，不该打扰设置页）
 */
async function loadMemories(): Promise<void> {
  loadingMemories.value = true;
  try {
    memories.value = await api.get<AiMemory[]>('/ai/memories');
  } catch {
    memories.value = [];
  } finally {
    loadingMemories.value = false;
  }
}

/**
 * 手动添加一条记忆。
 *
 * @throws 不抛异常：失败以 toast 提示
 */
async function addMemory(): Promise<void> {
  const content = memoryDraft.value.content.trim();
  if (!content) {
    toast.warning('请输入要记住的内容');
    return;
  }

  savingMemory.value = true;
  try {
    const created = await api.post<AiMemory>('/ai/memories', {
      content,
      category: memoryDraft.value.category,
    });
    memories.value = [...memories.value, created];
    memoryDraft.value = { content: '', category: memoryDraft.value.category };
    toast.success('已记住');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存失败');
  } finally {
    savingMemory.value = false;
  }
}

/**
 * 删除一条记忆。
 *
 * @param id 记忆 id
 * @throws 不抛异常：失败以 toast 提示
 */
async function removeMemory(id: string): Promise<void> {
  const target = memories.value.find((item) => item.id === id);
  const confirmed = await confirmDialog({
    title: '删除这条记忆？',
    description: `「${target?.content ?? id}」之后不会再出现在 AI 的上下文里。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await api.delete(`/ai/memories/${id}`);
    memories.value = memories.value.filter((item) => item.id !== id);
    toast.success('已删除');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/* ==================== 账户与安全 ==================== */

const currentPassword = ref('');
const newPassword = ref('');
const changingPassword = ref(false);

/**
 * 提交修改密码。
 */
async function changePassword(): Promise<void> {
  if (!currentPassword.value || !newPassword.value) {
    toast.warning('请填写当前密码与新密码');
    return;
  }

  changingPassword.value = true;
  try {
    const result = await api.patch<{ revokedSessions: number }>('/auth/password', {
      currentPassword: currentPassword.value,
      newPassword: newPassword.value,
    });

    currentPassword.value = '';
    newPassword.value = '';

    // 「销毁了其它会话」是有信息量的结果：用户会想知道别的设备是不是被踢了
    toast.success(
      result.revokedSessions > 0
        ? `密码已修改，其它 ${result.revokedSessions} 个设备的登录已失效`
        : '密码已修改',
    );
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '修改密码失败');
  } finally {
    changingPassword.value = false;
  }
}

/* ---------- 恢复码（忘记密码时「保留数据」的重置路径） ---------- */

/** 恢复码状态；null 表示尚未取得（拉取失败也不阻塞页面） */
const recovery = ref<{ enabled: boolean; createdAt: number | null } | null>(null);
/** 正在生成 / 撤销 */
const recoveryPending = ref(false);
/** 刚生成的恢复码明文：只存在内存里，关掉弹窗即丢弃 */
const issuedRecoveryCode = ref<string | null>(null);

/** 拉取恢复码状态 */
async function loadRecoveryStatus(): Promise<void> {
  try {
    recovery.value = await api.get<{ enabled: boolean; createdAt: number | null }>(
      '/auth/recovery-code',
    );
  } catch {
    recovery.value = null;
  }
}

/**
 * 生成恢复码。
 *
 * 明文只出现这一次（库里只有 scrypt 哈希），因此拿到后立刻弹窗展示，
 * 并把「关掉就再也取不出来」写进弹窗文案 —— 这是用户必须当场抄写的原因。
 */
async function generateRecovery(): Promise<void> {
  recoveryPending.value = true;
  try {
    const result = await api.post<{ code: string; createdAt: number }>('/auth/recovery-code');
    issuedRecoveryCode.value = result.code;
    recovery.value = { enabled: true, createdAt: result.createdAt };
    toast.success('恢复码已生成');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '生成恢复码失败');
  } finally {
    recoveryPending.value = false;
  }
}

/** 撤销恢复码：关掉这条重置路径（例如抄件丢失，担心泄露） */
async function revokeRecovery(): Promise<void> {
  const confirmed = await confirmDialog({
    title: '撤销恢复码？',
    description: '撤销后忘记密码只能在本机重置（会清空数据），确定继续？',
    confirmText: '撤销',
    danger: true,
  });
  if (!confirmed) return;

  recoveryPending.value = true;
  try {
    await api.delete('/auth/recovery-code');
    recovery.value = { enabled: false, createdAt: null };
    toast.success('恢复码已撤销');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '撤销恢复码失败');
  } finally {
    recoveryPending.value = false;
  }
}

/** 复制恢复码到剪贴板（抄写之外的第二条路） */
async function copyRecoveryCode(): Promise<void> {
  if (!issuedRecoveryCode.value) return;
  try {
    await navigator.clipboard.writeText(issuedRecoveryCode.value);
    toast.success('已复制到剪贴板');
  } catch {
    // 剪贴板在无权限/非安全上下文下会抛错，此时只能回到手抄
    toast.warning('复制失败，请手动抄写');
  }
}

// 进入「账户与安全」时拉一次状态：既不想在启动时就多发一个请求，
// 也不能等用户点开才发现状态是空的
watch(
  active,
  (panel) => {
    if (panel === 'security') void loadRecoveryStatus();
  },
  { immediate: true },
);

/* ==================== 通知 ==================== */

/** 浏览器通知权限 */
const notifyPermission = ref<NotificationPermission>('default');

/**
 * 申请通知权限。
 */
async function askNotifyPermission(): Promise<void> {
  if (typeof Notification === 'undefined') {
    toast.warning('当前环境不支持系统通知');
    return;
  }
  notifyPermission.value = await Notification.requestPermission();
}

/* ==================== 数据与备份 ==================== */

const systemInfo = ref<SystemInfo | null>(null);
const backups = ref<BackupEntry[]>([]);
const loadingSystem = ref(false);
const backingUp = ref(false);

/** 拉取系统信息与备份列表 */
async function loadSystem(): Promise<void> {
  loadingSystem.value = true;
  try {
    const [info, list] = await Promise.all([
      api.get<SystemInfo>('/system/info'),
      api.get<BackupEntry[]>('/system/backups'),
    ]);
    systemInfo.value = info;
    backups.value = list;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '读取系统信息失败');
  } finally {
    loadingSystem.value = false;
  }
}

/** 存储占用的堆叠条 */
const storageSegments = computed(() => {
  const storage = systemInfo.value?.storage;
  if (!storage) return [];

  const total = storage.databaseBytes + storage.uploadsBytes + storage.backupsBytes;
  if (total === 0) return [];

  return [
    { key: 'database', label: '数据库', bytes: storage.databaseBytes },
    { key: 'uploads', label: '附件', bytes: storage.uploadsBytes },
    { key: 'backups', label: '备份', bytes: storage.backupsBytes },
  ]
    .filter((item) => item.bytes > 0)
    .map((item) => ({ ...item, percent: (item.bytes / total) * 100 }));
});

/** 三类占用的总字节数 */
const totalBytes = computed(() => {
  const storage = systemInfo.value?.storage;
  if (!storage) return 0;
  return storage.databaseBytes + storage.uploadsBytes + storage.backupsBytes;
});

/**
 * 存储总量的展示形态：把 `formatBytes` 的「178.2 MB」拆成数值与单位两半。
 *
 * 设计稿里总量是大号数字 + 小号单位，需要先拆开才能分别排版。
 */
const totalStorageDisplay = computed(() => {
  const [value = '0', unit = 'B'] = formatBytes(totalBytes.value).split(' ');
  return { value, unit };
});

/**
 * 描述下一次自动备份的时间。
 *
 * @returns 形如「在 3 小时后」/「即将执行」
 */
function describeNextBackup(): string {
  const schedule = systemInfo.value?.backupSchedule;
  if (!schedule?.nextBackupAt) return '待定';

  const diff = schedule.nextBackupAt - Date.now();
  // 已经过期说明这一轮检查马上就会执行，不该显示成「-2 小时前」
  if (diff <= 0) return '即将执行';

  const hours = diff / 3_600_000;
  if (hours < 1) return `在 ${Math.max(1, Math.round(diff / 60_000))} 分钟后`;
  if (hours < 24) return `在 ${hours.toFixed(1)} 小时后`;
  return `在 ${(hours / 24).toFixed(1)} 天后`;
}

/**
 * 立即备份。
 */
async function runBackup(): Promise<void> {
  backingUp.value = true;
  try {
    const result = await api.post<{ entry: BackupEntry; pruned: string[]; total: number }>(
      '/system/backup',
    );
    await loadSystem();

    const prunedText =
      result.pruned.length > 0 ? `，并清理了 ${result.pruned.length} 份旧备份` : '';
    toast.success(`备份完成（${formatBytes(result.entry.bytes)}）${prunedText}`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '备份失败');
  } finally {
    backingUp.value = false;
  }
}

/**
 * 在文件管理器中打开目录。
 *
 * @param target 目录枚举名（服务端只认这三个值）
 */
async function reveal(target: 'dataDir' | 'uploadsDir' | 'backupsDir'): Promise<void> {
  try {
    await api.post('/system/reveal', { target });
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '打开目录失败');
  }
}

/* ==================== 危险区 ==================== */

const resetOpen = ref(false);
/** 用户手动输入的确认口令 */
const resetConfirmText = ref('');
const resetting = ref(false);

/** 口令完全匹配才允许执行 */
const resetReady = computed(() => resetConfirmText.value === '清空');

/**
 * 执行清空。
 */
async function doReset(): Promise<void> {
  if (!resetReady.value) return;

  resetting.value = true;
  try {
    const result = await api.post<ResetDataResult>('/system/reset-data', { confirm: '清空' });
    resetOpen.value = false;
    resetConfirmText.value = '';
    await loadSystem();

    // 一定要把备份文件名说出来：这是用户唯一的退路
    toast.success(`已清空。清空前的备份：${result.backupName}`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '清空失败');
  } finally {
    resetting.value = false;
  }
}

/* ==================== 生命周期 ==================== */

onMounted(async () => {
  // 授权列表与设置无关（它是独立的数据），单独拉一次
  void ai.loadApprovedUrls();
  // 记忆列表同理：AI 面板要展示「它记住了什么」
  void loadMemories();

  if (!settings.loaded) await settings.load();
  if (typeof Notification !== 'undefined') notifyPermission.value = Notification.permission;

  // 存储与备份信息只在需要时才有用，但首次进入也拉一次 ——
  // 侧栏不展示它，而用户点进「数据与备份」时不该再等一次网络
  void loadSystem();
});
</script>

<template>
  <div class="settings">
    <header class="page-head">
      <div>
        <h1 class="page-title">设置</h1>
        <p class="page-sub">外观、账户、AI、通知与数据管理</p>
      </div>
      <span v-if="saving" class="saving-hint">保存中…</span>
    </header>

    <div class="set-layout">
      <!-- ==================== 分组导航 ==================== -->
      <nav class="set-nav wb-glass" aria-label="设置分组">
        <button
          v-for="panel in PANELS"
          :key="panel.key"
          class="setnav-item"
          :class="{ 'is-active': active === panel.key }"
          type="button"
          :aria-current="active === panel.key ? 'true' : undefined"
          @click="active = panel.key"
        >
          <WbIcon :name="panel.icon" :size="15" />
          {{ panel.label }}
        </button>
      </nav>

      <div class="set-panels">
        <!-- ==================== 个人信息 ==================== -->
        <WbCard v-if="active === 'profile'">
          <template #header><div class="set-title">个人信息</div></template>

          <!--
            身份卡：名片式的「最终效果」预览 —— 头像、名字、用户名一眼可见，
            改昵称或换头像时实时变化，不用保存就能确认设置的是什么。
          -->
          <div class="profile-id">
            <WbAvatar :text="avatarPreview" :src="avatarSrc ?? undefined" :size="52" />
            <div class="profile-id__meta">
              <div class="profile-id__name">
                {{ profileName.trim() || auth.user?.displayName || '本地用户' }}
              </div>
              <div class="profile-id__sub">@{{ auth.user?.username }}</div>
            </div>
          </div>

          <!--
            头像：点击圆形预览或「上传图片」都能选文件，上传即生效；
            有图时可移除，回退到下面的字符头像。预览套渐变描边环，
            与设计稿头像的光晕语言一致。
          -->
          <SettingRow
            label="头像"
            desc="支持 PNG / JPG / GIF / WebP，不超过 2 MB；移除后回退到字符头像"
          >
            <div class="avatar-ctl">
              <button
                class="avatar-edit"
                type="button"
                :disabled="avatarBusy"
                aria-label="更换头像图片"
                @click="pickAvatar"
              >
                <WbAvatar :text="avatarPreview" :src="avatarSrc ?? undefined" :size="56" />
                <span class="avatar-edit__mask" aria-hidden="true">
                  <WbIcon :name="hasAvatarImage ? 'image' : 'upload'" :size="13" />
                  {{ hasAvatarImage ? '更换' : '上传' }}
                </span>
              </button>
              <div class="avatar-ctl__ops">
                <WbButton size="sm" variant="glass" :loading="avatarBusy" @click="pickAvatar">
                  {{ hasAvatarImage ? '更换图片' : '上传图片' }}
                </WbButton>
                <WbButton
                  v-if="hasAvatarImage"
                  size="sm"
                  variant="ghost"
                  :disabled="avatarBusy"
                  @click="removeAvatarImage"
                >
                  移除
                </WbButton>
              </div>
            </div>
          </SettingRow>

          <SettingRow label="昵称" desc="显示在侧栏与顶栏用户区，最多 20 个字">
            <WbInput
              v-model="profileName"
              class="profile__input"
              size="sm"
              :maxlength="20"
              placeholder="怎么称呼你"
              aria-label="昵称"
            />
          </SettingRow>

          <SettingRow label="头像字符" desc="未上传图片时显示的字符头像，支持 emoji">
            <WbInput
              v-model="profileAvatar"
              class="profile__input"
              size="sm"
              :maxlength="4"
              placeholder="如 M 或 🦊"
              aria-label="头像字符"
            />
          </SettingRow>

          <div class="profile__actions">
            <WbButton size="sm" :loading="profileSaving" @click="saveProfileInfo">保存</WbButton>
          </div>

          <!-- 隐藏的文件选择框：真正的选择入口是上面的头像预览与按钮 -->
          <input
            ref="avatarFileInput"
            class="profile__file"
            type="file"
            :accept="AVATAR_ACCEPT"
            @change="onAvatarFileChange"
          />
        </WbCard>

        <!-- ==================== 外观 ==================== -->
        <WbCard v-else-if="active === 'appearance'">
          <template #header><div class="set-title">外观</div></template>

          <SettingRow label="主题模式" desc="跟随系统将在系统切换亮暗时自动变化">
            <div class="seg">
              <button
                v-for="option in THEME_OPTIONS"
                :key="option.value"
                type="button"
                :class="{ 'is-active': theme.mode === option.value }"
                @click="theme.setTheme(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </SettingRow>

          <SettingRow label="界面字体" :desc="FONT_HINT">
            <WbSelect
              :model-value="theme.font"
              :options="FONT_OPTIONS"
              aria-label="界面字体"
              @update:model-value="(value: string) => theme.setFont(value as FontKey)"
            />
          </SettingRow>

          <!--
            强调色：设计稿形态是「色点 + 名称」的胶囊（不是裸色点）——
            「石墨 · 素底」这类名字必须念出来，只给色点用户分不清两套灰蓝。
          -->
          <SettingRow label="强调色" desc="渐变 · 纯色 · 素底共 9 套，点击立即生效并记住">
            <div class="accent-grid" role="radiogroup" aria-label="强调色">
              <button
                v-for="accent in ACCENT_DESCRIPTORS"
                :key="accent.key"
                class="accent-item"
                :class="{ 'is-active': theme.accent === accent.key }"
                type="button"
                role="radio"
                :aria-checked="theme.accent === accent.key"
                @click="theme.setAccent(accent.key as AccentKey)"
              >
                <i class="accent-dot" :class="`accent-dot--${accent.key}`" aria-hidden="true" />
                <span class="accent-name">{{ accent.label }}</span>
                <WbIcon
                  v-if="theme.accent === accent.key"
                  class="accent-check"
                  name="check"
                  :size="13"
                />
              </button>
            </div>
          </SettingRow>

          <!--
            四档含 off：无 GPU 加速环境（远程桌面、部分 Linux）backdrop-filter
            会明显掉帧，纯色降级是可用的兜底，必须让用户够得着。
          -->
          <SettingRow label="玻璃材质浓度" desc="调整全站 backdrop-filter 模糊半径，即时预览">
            <div class="seg">
              <WbTooltip
                v-for="option in GLASS_DESCRIPTORS"
                :key="option.key"
                :content="option.desc"
                style="display: inline-flex; line-height: inherit"
              >
                <button
                  type="button"
                  :class="{ 'is-active': theme.glass === option.key }"
                  @click="theme.setGlass(option.key)"
                >
                  {{ option.label }}
                </button>
              </WbTooltip>
            </div>
          </SettingRow>

          <SettingRow label="侧栏宽度" desc="拖动实时预览，松手后自动保存">
            <div class="width-ctl">
              <input
                class="width-range"
                type="range"
                :min="SIDEBAR_WIDTH.min"
                :max="SIDEBAR_WIDTH.max"
                :value="settings.sidebarWidth"
                aria-label="侧栏宽度"
                @input="settings.setSidebarWidth(Number(($event.target as HTMLInputElement).value))"
              />
              <span class="width-num">{{ settings.sidebarWidth }}px</span>
            </div>
          </SettingRow>

          <!--
            侧栏菜单显隐：与「仪表盘快捷入口」同一套分工 —— 设置只存 key 子集，
            图标文案在 constants/nav.ts。「设置」是设置页的唯一入口（命令面板只做搜索），
            开关锁死不让关；侧栏渲染端同样强制保留它，双保险。
          -->
          <SettingRow
            label="侧边栏菜单"
            desc="关闭的菜单从侧栏隐藏，随时可以再打开；「设置」始终显示"
            stacked
          >
            <div class="nav-toggles" role="group" aria-label="侧边栏菜单显示开关">
              <button
                v-for="item in NAV_SOURCE"
                :key="item.key"
                class="nav-toggle"
                :class="{ 'is-active': navVisible(item.key) }"
                type="button"
                :disabled="item.key === 'settings'"
                :aria-pressed="navVisible(item.key)"
                @click="toggleNav(item.key)"
              >
                <WbIcon :name="item.icon" :size="13" />
                {{ item.label }}
              </button>
            </div>
          </SettingRow>
        </WbCard>

        <!-- ==================== 账户与安全 ==================== -->
        <WbCard v-else-if="active === 'security'">
          <template #header><div class="set-title">账户与安全</div></template>

          <!--
            修改密码：设计稿是右侧 290px 纵向表单（当前密码 → 新密码 → 更新按钮），
            而不是横排一行 —— 纵向的视觉动线更符合「从旧到新再到提交」。
          -->
          <SettingRow
            label="修改密码"
            desc="单用户模式 · 密码使用 scrypt 加盐哈希存储，本机不存明文"
          >
            <div class="password-form">
              <WbInput
                v-model="currentPassword"
                type="password"
                size="sm"
                autocomplete="current-password"
                placeholder="当前密码"
                aria-label="当前密码"
              />
              <!--
                autocomplete 必须显式声明：缺省时浏览器无法判断场景，
                聚焦时会触发原生的自动填充 UI（Safari 强密码建议描边 /
                Chrome 保存密码高亮），看起来就像「没用封装组件的原生框」。
              -->
              <WbInput
                v-model="newPassword"
                type="password"
                size="sm"
                autocomplete="new-password"
                placeholder="新密码（至少 8 位）"
                aria-label="新密码"
              />
              <WbButton
                class="password-submit"
                size="sm"
                :loading="changingPassword"
                @click="changePassword"
              >
                更新密码
              </WbButton>
            </div>
          </SettingRow>

          <!--
            恢复码：忘记密码时**唯一能保留数据**的重置路径。
            服务端只存哈希，因此生成时必须当场抄写（见上方 generateRecovery）。
          -->
          <SettingRow
            label="恢复码"
            desc="忘记密码时凭它重置，笔记与待办完整保留；服务端只存哈希，读不出明文"
          >
            <div class="recovery-form">
              <p class="recovery-state" :class="{ 'is-warning': !recovery?.enabled }">
                <template v-if="recovery?.enabled">
                  已设置 · 生成于 {{ formatRelativeTime(recovery.createdAt ?? 0) }}
                </template>
                <template v-else>未设置 —— 忘记密码将只能清空数据后重来</template>
              </p>
              <div class="recovery-actions">
                <WbButton size="sm" :loading="recoveryPending" @click="generateRecovery">
                  {{ recovery?.enabled ? '重新生成' : '生成恢复码' }}
                </WbButton>
                <WbButton
                  v-if="recovery?.enabled"
                  variant="ghost"
                  size="sm"
                  :disabled="recoveryPending"
                  @click="revokeRecovery"
                >
                  撤销
                </WbButton>
              </div>
            </div>
          </SettingRow>

          <!-- 设计稿形态：三档 seg（永不 / 15 分钟 / 1 小时），与契约枚举一一对应 -->
          <SettingRow label="自动锁定" desc="无操作后锁定工作台，需输入密码解锁">
            <div class="seg" role="radiogroup" aria-label="自动锁定时间">
              <button
                v-for="value in AUTO_LOCK_MINUTES"
                :key="value"
                type="button"
                role="radio"
                :aria-checked="valueOf('security.autoLockMinutes', 15) === value"
                :class="{ 'is-active': valueOf('security.autoLockMinutes', 15) === value }"
                @click="write('security.autoLockMinutes', value)"
              >
                {{ AUTO_LOCK_LABELS[value] }}
              </button>
            </div>
          </SettingRow>

          <!-- 0 = 永久（后端按 365 天签发），不是「关浏览器失效」 -->
          <SettingRow label="登录有效期" desc="勾选「记住我」时会话的保持时长">
            <div class="seg" role="radiogroup" aria-label="登录有效期">
              <button
                v-for="value in SESSION_DAYS"
                :key="value"
                type="button"
                role="radio"
                :aria-checked="valueOf('security.sessionDays', 30) === value"
                :class="{ 'is-active': valueOf('security.sessionDays', 30) === value }"
                @click="write('security.sessionDays', value)"
              >
                {{ SESSION_DAYS_LABELS[value] }}
              </button>
            </div>
          </SettingRow>
        </WbCard>

        <!-- ==================== 番茄钟 ==================== -->
        <WbCard v-else-if="active === 'pomodoro'">
          <template #header><div class="set-title">番茄钟</div></template>

          <SettingRow label="专注时长" desc="每完成一个专注算一个番茄">
            <WbSelect
              :model-value="String(valueOf('pomodoro.focusMinutes', 25))"
              :options="FOCUS_SELECT_OPTIONS"
              size="sm"
              aria-label="专注时长"
              @update:model-value="(v: string) => write('pomodoro.focusMinutes', Number(v))"
            />
          </SettingRow>

          <SettingRow label="短休息" desc="每个番茄之后的休息时长">
            <WbSelect
              :model-value="String(valueOf('pomodoro.shortBreakMinutes', 5))"
              :options="SHORT_BREAK_SELECT_OPTIONS"
              size="sm"
              aria-label="短休息时长"
              @update:model-value="(v: string) => write('pomodoro.shortBreakMinutes', Number(v))"
            />
          </SettingRow>

          <SettingRow label="长休息" desc="一轮结束后的休息时长">
            <WbSelect
              :model-value="String(valueOf('pomodoro.longBreakMinutes', 15))"
              :options="LONG_BREAK_SELECT_OPTIONS"
              size="sm"
              aria-label="长休息时长"
              @update:model-value="(v: string) => write('pomodoro.longBreakMinutes', Number(v))"
            />
          </SettingRow>

          <SettingRow label="每轮番茄数" desc="完成这么多个专注后进入长休息">
            <WbSelect
              :model-value="String(valueOf('pomodoro.roundsPerCycle', 4))"
              :options="ROUNDS_SELECT_OPTIONS"
              size="sm"
              aria-label="每轮番茄数"
              @update:model-value="(v: string) => write('pomodoro.roundsPerCycle', Number(v))"
            />
          </SettingRow>

          <SettingRow label="自动进入下一阶段" desc="关闭后每个阶段结束都需要手动点开始">
            <WbSwitch
              :model-value="valueOf('pomodoro.autoNext', true)"
              @update:model-value="write('pomodoro.autoNext', $event)"
            />
          </SettingRow>

          <p class="panel-hint">
            修改后会立即用于**下一次**开始计时；正在进行的计时不受影响 ——
            中途改时长会让已经走了一半的进度失去参照。
          </p>
        </WbCard>

        <!-- ==================== 下班倒计时 ==================== -->
        <WbCard v-else-if="active === 'offwork'">
          <template #header><div class="set-title">下班倒计时</div></template>

          <SettingRow label="上下班时间" desc="配置工作时间与工作日；非工作日仪表盘显示「休息日」">
            <WbButton size="sm" @click="offworkModalOpen = true">修改</WbButton>
          </SettingRow>

          <div class="offwork-summary">
            <span
              >上班 <b>{{ offworkSummary.start }}</b></span
            >
            <span
              >下班 <b>{{ offworkSummary.end }}</b></span
            >
            <span>工作日：{{ offworkSummary.dayText }}</span>
          </div>

          <p class="panel-hint">
            这里只存本地时刻，倒计时按你电脑的时区现算；{{
              offworkSummary.crossDay
                ? '下班早于上班时间时按跨天计算。'
                : '过了下班时间就停在「已到下班时间」，不会跳到明天。'
            }}
          </p>
        </WbCard>

        <!-- ==================== AI 助手 ==================== -->
        <WbCard v-else-if="active === 'ai'">
          <template #header><div class="set-title">AI 助手</div></template>

          <!--
            供应商配置档案：可保存多套「提供商 + 模型 + Key」组合，
            在 AI 助手输入区随时切换。Key 存本地设置库（不再是 .env），
            桌面端打包后没有可编辑的 .env，界面直配是唯一可行路径。
          -->
          <div class="set-sub">
            <div class="set-sub__head">
              <span>供应商与模型</span>
              <WbButton size="sm" variant="ghost" @click="openCreateProfile">
                <template #icon><WbIcon name="plus" :size="13" /></template>
                新增配置
              </WbButton>
            </div>

            <p v-if="aiProfiles.length === 0" class="set-sub__empty">
              还没有配置，当前使用服务端 .env 的兜底配置 （Key：{{
                systemInfo?.aiApiKeyMasked ?? '未配置'
              }}）。
            </p>

            <ul v-else class="profile-list">
              <li
                v-for="profile in aiProfiles"
                :key="profile.id"
                class="profile"
                :class="{ 'is-active': profile.id === activeProfileId }"
              >
                <button
                  class="profile__main"
                  type="button"
                  :aria-label="`使用配置 ${profile.name}`"
                  @click="activateProfile(profile.id)"
                >
                  <span class="profile__name">
                    {{ profile.name }}
                    <WbTag v-if="profile.id === activeProfileId" tone="green" size="sm">
                      使用中
                    </WbTag>
                  </span>
                  <span class="profile__meta">
                    {{ AI_PROVIDER_LABELS[profile.provider] }} · {{ profile.model }}
                    <template v-if="profile.baseUrl"> · {{ profile.baseUrl }} </template>
                  </span>
                </button>
                <span class="profile__acts">
                  <span class="profile__key" :class="{ 'is-set': profile.apiKey !== '' }">
                    {{ profile.apiKey !== '' ? '已设 Key' : '未设 Key' }}
                  </span>
                  <button class="profile-act" type="button" @click="openEditProfile(profile)">
                    编辑
                  </button>
                  <button
                    class="profile-act profile-act--danger"
                    type="button"
                    @click="removeProfile(profile.id)"
                  >
                    删除
                  </button>
                </span>
              </li>
            </ul>

            <p class="panel-hint">
              点击配置即可设为当前使用；AI 助手输入区也可以随时切换。 未设 Key
              的配置不会被使用，将回落到 .env 配置。
            </p>
          </div>

          <SettingRow label="流式输出" desc="逐字返回回复，体验更流畅">
            <WbSwitch
              :model-value="valueOf('ai.stream', true)"
              @update:model-value="write('ai.stream', $event)"
            />
          </SettingRow>

          <SettingRow
            label="允许读取网页"
            desc="开启后 AI 可读取你或它给出的网址（受 SSRF 防护限制，不能访问内网）"
          >
            <WbSwitch
              :model-value="valueOf('ai.webSearch', false)"
              @update:model-value="write('ai.webSearch', $event)"
            />
          </SettingRow>

          <!--
            工具调用卡片的展示方式。写操作的确认卡片**任何模式下都完整显示**：
            二次确认是安全防线，「隐藏」只对只读记录生效。
          -->
          <SettingRow
            label="工具调用卡片"
            desc="AI 查询、读取数据时的过程展示方式；写操作确认卡片不受影响"
          >
            <WbSelect
              :model-value="valueOf('ai.toolCardDisplay', 'full')"
              :options="TOOL_CARD_DISPLAY_OPTIONS"
              size="sm"
              aria-label="工具调用卡片展示方式"
              @update:model-value="(value: string) => write('ai.toolCardDisplay', value)"
            />
          </SettingRow>

          <!--
            已允许读取的地址：**必须能看见、也必须能收回**。

            AI 读取网页是逐次批准的，而批准会被记住（同一个会话里
            同一个地址不再询问）。一个只能给、不能收的授权不是授权；
            而看不见授权列表的授权，用户根本不知道自己给过什么。
          -->
          <div class="set-sub">
            <div class="set-sub__head">
              <span>AI 已被允许读取的地址</span>
              <span class="set-sub__count">{{ ai.approvedUrls.length }}</span>
            </div>

            <p v-if="ai.approvedUrls.length === 0" class="set-sub__empty">
              还没有。AI 每次要读取网页时都会先问你，你允许过的地址会出现在这里。
            </p>

            <ul v-else class="approval-list">
              <li v-for="item in ai.approvedUrls" :key="item.id" class="approval">
                <span class="approval__url truncate">{{ item.url }}</span>
                <span class="approval__time">{{ formatRelativeTime(item.approvedAt) }}</span>
                <WbButton size="sm" variant="ghost" @click="ai.forgetApproval(item.id)">
                  移除
                </WbButton>
              </li>
            </ul>

            <p class="panel-hint">
              授权<strong>按确切地址</strong>生效，而且只在<strong>当前会话</strong>内有效 ——
              同一个站点的另一个地址仍会重新询问。
              这是刻意的：任何站点的开放重定向或回显参数的端点都能被当成数据外泄出口，
              因此授权不能覆盖整个站点。
            </p>
          </div>

          <!--
            AI 记忆：模型在对话里也能经 save_memory / delete_memory 维护（走二次确认），
            这里是同一份数据的手动管理入口 ——
            用户必须能看见并删掉 AI「记住」的一切。
          -->
          <div class="set-sub">
            <div class="set-sub__head">
              <span>AI 记忆</span>
              <span class="set-sub__count">{{ memories.length }}</span>
            </div>

            <p class="set-sub__empty" style="margin-top: 6px">
              这些内容会在<strong>每次对话</strong>时自动提供给 AI（偏好、项目背景、常用约定）。
              对话里说「记住…」AI 也会保存到这里（需你确认）。
            </p>

            <ul v-if="memories.length > 0" class="memory-list">
              <li v-for="item in memories" :key="item.id" class="memory">
                <WbTag size="sm">{{ MEMORY_CATEGORY_LABELS[item.category] }}</WbTag>
                <span class="memory__content">{{ item.content }}</span>
                <WbButton size="sm" variant="ghost" @click="removeMemory(item.id)">删除</WbButton>
              </li>
            </ul>

            <div class="memory-form">
              <WbSelect
                v-model="memoryDraft.category"
                :options="memoryCategoryOptions"
                size="sm"
                aria-label="记忆分类"
                class="memory-form__category"
              />
              <WbInput
                v-model="memoryDraft.content"
                size="sm"
                placeholder="让 AI 长期记住一件事，如：代码注释用中文"
                aria-label="记忆内容"
                class="memory-form__input"
                @keydown.enter="addMemory"
              />
              <WbButton size="sm" :loading="savingMemory" @click="addMemory">添加</WbButton>
            </div>
          </div>

          <p class="panel-hint">
            设置立即生效。API 地址由服务端 <code>.env</code> 的
            <code>AI_BASE_URL</code> 决定，<strong>不能</strong>在界面上填 ——
            允许填任意地址等于让服务端带着 Key 去请求任何地方（含内网）。
          </p>
        </WbCard>

        <!-- ==================== 通知 ==================== -->
        <WbCard v-else-if="active === 'notify'">
          <template #header><div class="set-title">通知</div></template>

          <SettingRow
            v-if="notifyPermission !== 'granted'"
            label="系统通知权限"
            desc="未授权时所有通知都不会出现，也不会报错 —— 只会在你需要提醒的那一刻才发现"
          >
            <WbButton size="sm" variant="glass" @click="askNotifyPermission">
              {{ notifyPermission === 'denied' ? '已被拒绝，请在系统设置中开启' : '申请权限' }}
            </WbButton>
          </SettingRow>

          <SettingRow label="待办到期提醒" desc="通过系统通知提醒即将到期的任务">
            <WbSwitch
              :model-value="valueOf('notify.todoDue', true)"
              @update:model-value="write('notify.todoDue', $event)"
            />
          </SettingRow>

          <SettingRow label="提前提醒" desc="在截止时间前多少分钟收到通知">
            <WbSelect
              :model-value="String(valueOf('notify.aheadMinutes', 30))"
              :options="AHEAD_SELECT_OPTIONS"
              size="sm"
              aria-label="提前提醒时间"
              @update:model-value="(v: string) => write('notify.aheadMinutes', Number(v))"
            />
          </SettingRow>

          <SettingRow label="逾期催办" desc="每天早上汇总已逾期任务">
            <WbSwitch
              :model-value="valueOf('notify.overdueDigest', true)"
              @update:model-value="write('notify.overdueDigest', $event)"
            />
          </SettingRow>

          <SettingRow label="番茄钟结束提醒" desc="专注或休息结束时通知你">
            <WbSwitch
              :model-value="valueOf('notify.pomodoroEnd', true)"
              @update:model-value="write('notify.pomodoroEnd', $event)"
            />
          </SettingRow>

          <SettingRow label="提示音" desc="通知附带轻微提示音">
            <WbSwitch
              :model-value="valueOf('notify.sound', false)"
              @update:model-value="write('notify.sound', $event)"
            />
          </SettingRow>
        </WbCard>

        <!-- ==================== 数据与备份 ==================== -->
        <template v-else-if="active === 'data'">
          <WbCard>
            <template #header>
              <div class="card-head">
                <div class="set-title">存储位置</div>
                <WbButton size="sm" variant="glass" @click="reveal('dataDir')">
                  <template #icon><WbIcon name="folder" :size="14" /></template>
                  在访达中打开
                </WbButton>
              </div>
            </template>

            <dl class="paths">
              <div>
                <dt>数据目录</dt>
                <dd>
                  <code>{{ systemInfo?.dataDir ?? '…' }}</code>
                </dd>
              </div>
              <div>
                <dt>附件</dt>
                <dd>
                  <code>{{ systemInfo?.uploadsDir ?? '…' }}</code>
                </dd>
              </div>
              <div>
                <dt>备份</dt>
                <dd>
                  <code>{{ systemInfo?.backupsDir ?? '…' }}</code>
                </dd>
              </div>
            </dl>
          </WbCard>

          <WbCard>
            <template #header>
              <div class="card-head">
                <div>
                  <div class="set-title">存储占用</div>
                  <div class="storage-total">
                    {{ totalStorageDisplay.value }}
                    <span class="storage-unit">{{ totalStorageDisplay.unit }}</span>
                  </div>
                </div>
                <WbButton size="sm" :loading="backingUp" @click="runBackup">
                  <template #icon><WbIcon name="download" :size="14" /></template>
                  立即备份
                </WbButton>
              </div>
            </template>

            <div class="usage-bar" role="img" aria-label="存储占用构成">
              <WbTooltip
                v-for="segment in storageSegments"
                :key="segment.key"
                :content="`${segment.label}：${formatBytes(segment.bytes)}`"
                :style="{ width: `${segment.percent}%`, height: '100%', display: 'flex' }"
              >
                <i :class="`usage-bar--${segment.key}`" style="width: 100%" />
              </WbTooltip>
            </div>

            <ul class="usage-legend">
              <li>
                <span class="dot dot--database" />数据库
                <span class="usage-value">{{
                  formatBytes(systemInfo?.storage.databaseBytes ?? 0)
                }}</span>
              </li>
              <li>
                <span class="dot dot--uploads" />附件（{{ systemInfo?.storage.uploadsCount ?? 0 }}
                个）
                <span class="usage-value">{{
                  formatBytes(systemInfo?.storage.uploadsBytes ?? 0)
                }}</span>
              </li>
              <li>
                <span class="dot dot--backups" />备份（{{ systemInfo?.storage.backupsCount ?? 0 }}
                份）
                <span class="usage-value">{{
                  formatBytes(systemInfo?.storage.backupsBytes ?? 0)
                }}</span>
              </li>
            </ul>
          </WbCard>

          <WbCard>
            <template #header><div class="set-title">自动备份</div></template>

            <SettingRow
              label="启用自动备份"
              desc="按频率打包数据库与附件。检查在服务端进行，因此需要服务在运行。"
            >
              <WbSwitch
                :model-value="valueOf('backup.autoEnabled', true)"
                @update:model-value="writeAndRefresh('backup.autoEnabled', $event)"
              />
            </SettingRow>

            <!-- 把「配置了」变成「看得见在跑」：只有开关而没有下文，
                 用户无法判断它到底有没有生效、下次什么时候跑 -->
            <SettingRow label="调度状态" desc="服务端每 30 分钟检查一次是否到了该备份的时间">
              <div class="schedule-state">
                <template v-if="systemInfo?.backupSchedule.enabled">
                  <WbTag :tone="systemInfo.backupSchedule.running ? 'blue' : 'green'" size="sm">
                    {{ systemInfo.backupSchedule.running ? '正在备份' : '已启用' }}
                  </WbTag>
                  <span class="schedule-text"> 下次约 {{ describeNextBackup() }} </span>
                </template>
                <WbTag v-else tone="default" size="sm">已关闭</WbTag>
              </div>
            </SettingRow>

            <!-- 设计稿形态：两档 seg。「保留 N 份」跟着保留份数动态写，
                 否则用户改了份数却仍看到「10 份」的旧文案 -->
            <SettingRow
              label="备份频率"
              :desc="`保留最近 ${valueOf('backup.keepCount', 10)} 份备份，超出自动清理`"
            >
              <div class="seg" role="radiogroup" aria-label="备份频率">
                <button
                  v-for="item in BACKUP_FREQUENCIES"
                  :key="item.value"
                  type="button"
                  role="radio"
                  :aria-checked="valueOf('backup.frequency', 'daily') === item.value"
                  :class="{ 'is-active': valueOf('backup.frequency', 'daily') === item.value }"
                  @click="writeAndRefresh('backup.frequency', item.value)"
                >
                  {{ item.label }}
                </button>
              </div>
            </SettingRow>

            <SettingRow label="保留份数" desc="超出后会清理最旧的备份">
              <WbSelect
                :model-value="String(valueOf('backup.keepCount', 10))"
                :options="KEEP_COUNT_OPTIONS"
                size="sm"
                aria-label="保留份数"
                @update:model-value="(value: string) => write('backup.keepCount', Number(value))"
              />
            </SettingRow>

            <p class="panel-hint">
              备份包为 <code>.tar.gz</code>，内含 manifest.json（含校验和）、数据库快照与附件。
              恢复需先停止服务，步骤见 <code>docs/数据库设计.md</code> §6.3 ——
              <strong>刻意不做成按钮</strong>：覆盖线上库不可逆，一个误触就没了。
            </p>
          </WbCard>

          <WbCard>
            <template #header>
              <div class="card-head">
                <div class="set-title">已有备份</div>
                <span class="card-sub">{{ backups.length }} 份</span>
              </div>
            </template>

            <div v-if="backups.length > 0" class="backup-list">
              <div v-for="item in backups" :key="item.name" class="backup-item">
                <WbIcon name="download" :size="15" />
                <div class="backup-main">
                  <div class="backup-name">{{ item.name }}</div>
                  <div class="backup-meta">{{ formatRelativeTime(item.createdAt) }}</div>
                </div>
                <span class="backup-size">{{ formatBytes(item.bytes) }}</span>
              </div>
            </div>

            <WbEmpty
              v-else-if="!loadingSystem"
              icon="download"
              size="sm"
              title="还没有备份"
              description="点上面的「立即备份」生成第一份。"
            />
          </WbCard>

          <!-- 危险区 -->
          <WbCard class="danger">
            <template #header><div class="set-title set-title--danger">危险区</div></template>

            <SettingRow
              label="清空全部数据"
              desc="清空全部笔记、待办、收藏、文件与 AI 会话，操作不可恢复（执行前会强制备份一次，用户与设置保留）"
            >
              <WbButton size="sm" variant="danger" @click="resetOpen = true">
                清空所有数据
              </WbButton>
            </SettingRow>
          </WbCard>
        </template>

        <!-- ==================== 关于 ==================== -->
        <WbCard v-else>
          <template #header><div class="set-title">关于</div></template>

          <!-- 品牌区（设计稿形态：居中 logo + 名称 + 版本）。
               统计标签只放**拿得到真实数据**的两项（附件 / 备份）；
               笔记 / 待办 / 收藏的总数需要为四个数字发四个分页请求，
               不如在后端加一个汇总接口 —— 不拿假数字凑数。 -->
          <div class="about-brand">
            <div class="about-logo"><AppLogo :size="30" tone="on-brand" /></div>
            <div class="about-name">夕梦工作助手</div>
            <div class="about-sub">
              版本 {{ APP_VERSION }}（Phase 1）· 本地单用户 · 数据不出本机
            </div>
            <div class="about-tags">
              <WbTag tone="blue" size="sm">附件 {{ systemInfo?.storage.uploadsCount ?? 0 }}</WbTag>
              <WbTag tone="green" size="sm">备份 {{ systemInfo?.storage.backupsCount ?? 0 }}</WbTag>
            </div>

            <!-- 更新提示：进入「关于」时查一次，点击直接打开对应 tag 的 Releases -->
            <div class="about-update">
              <template v-if="updateStatus === 'available'">
                <WbTag tone="orange" size="sm">发现新版本 {{ latestTag }}</WbTag>
                <span class="about-update__hint">可前往 GitHub Releases 下载安装</span>
                <a
                  class="about-update__action"
                  :href="latestUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <WbIcon name="download" :size="14" />
                  下载更新
                </a>
              </template>
              <span v-else-if="updateStatus === 'checking'" class="about-update__hint">
                正在检查更新…
              </span>
              <span v-else-if="updateStatus === 'current'" class="about-update__hint">
                已是最新版本
              </span>
              <button
                v-else-if="updateStatus === 'error'"
                class="about-update__retry"
                type="button"
                @click="checkUpdate(true)"
              >
                检查失败（{{ updateError }}）· 重试
              </button>
              <button v-else class="about-update__retry" type="button" @click="checkUpdate()">
                检查更新
              </button>
            </div>
          </div>

          <dl class="paths">
            <div>
              <dt>运行模式</dt>
              <dd>{{ systemInfo?.nodeEnv ?? '…' }}</dd>
            </div>
            <div>
              <dt>监听地址</dt>
              <dd>
                <code>{{ systemInfo?.host ?? '…' }}:{{ systemInfo?.port ?? '…' }}</code>
                <WbTag v-if="systemInfo?.host === '127.0.0.1'" tone="green" size="sm">仅本机</WbTag>
              </dd>
            </div>
            <div>
              <dt>数据库</dt>
              <dd>
                <code>{{ systemInfo?.databasePath ?? '…' }}</code>
              </dd>
            </div>
          </dl>

          <SettingRow label="相关链接" desc="设计系统与组件的验收入口，不需要登录">
            <WbButton size="sm" variant="glass" @click="router.push('/dev/ui')">
              <template #icon><WbIcon name="palette" :size="14" /></template>
              组件与配色矩阵
            </WbButton>
          </SettingRow>

          <p class="panel-hint">
            只监听 127.0.0.1 是刻意的：若改成 0.0.0.0，同一 Wi-Fi 下任何人都能访问你的全部数据。
          </p>
        </WbCard>
      </div>
    </div>

    <!--
      ==================== 恢复码明文 ====================
      只在这一刻存在：关掉弹窗即丢弃，服务端也读不出来。
    -->
    <WbModal
      :model-value="issuedRecoveryCode !== null"
      title="请抄写恢复码"
      size="sm"
      @update:model-value="(visible: boolean) => !visible && (issuedRecoveryCode = null)"
    >
      <p class="confirm-text">
        这串字符<strong>只显示这一次</strong>：服务端只保存哈希，关闭后我们无法再为你取出。
        请抄写到纸上，或存进密码管理器。
      </p>
      <div class="recovery-code">{{ issuedRecoveryCode }}</div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="copyRecoveryCode">复制</WbButton>
        <WbButton size="sm" @click="close">我已抄好</WbButton>
      </template>
    </WbModal>

    <!-- ==================== 清空确认 ==================== -->
    <WbModal
      :model-value="resetOpen"
      title="清空全部数据"
      size="sm"
      @update:model-value="(visible: boolean) => !visible && (resetOpen = false)"
    >
      <p class="confirm-text">
        此操作会删除所有待办、笔记、收藏、附件与专注记录，<strong>不可撤销</strong>。
        执行前会自动备份一次，用户与设置会保留。
      </p>
      <p class="confirm-text">请输入「<strong>清空</strong>」两个字以确认：</p>
      <WbInput v-model="resetConfirmText" size="sm" placeholder="清空" aria-label="确认口令" />

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton
          variant="danger"
          size="sm"
          :disabled="!resetReady"
          :loading="resetting"
          @click="doReset"
        >
          确认清空
        </WbButton>
      </template>
    </WbModal>

    <!-- ==================== AI 档案编辑 ==================== -->
    <WbModal
      :model-value="profileModalOpen"
      :title="editingProfileId !== null ? '编辑配置' : '新增配置'"
      size="sm"
      @update:model-value="(visible: boolean) => !visible && (profileModalOpen = false)"
    >
      <div class="profile-form">
        <label class="profile-form__field">
          <span>名称</span>
          <WbInput v-model="profileDraft.name" size="sm" placeholder="如：DeepSeek 官方" />
        </label>
        <label class="profile-form__field">
          <span>提供商</span>
          <WbSelect
            :model-value="profileDraft.provider"
            :options="AI_PROVIDER_OPTIONS"
            size="sm"
            aria-label="提供商"
            @update:model-value="onProviderChange"
          />
        </label>
        <label class="profile-form__field">
          <span>接口地址（Base URL）</span>
          <WbInput v-model="profileDraft.baseUrl" size="sm" :placeholder="baseUrlPlaceholder" />
          <small class="profile-form__hint">留空使用默认地址；接口地址变更时可在此手动覆盖。</small>
        </label>
        <div class="profile-form__field">
          <span>模型名</span>
          <div class="profile-form__model">
            <WbInput
              v-if="modelMode === 'manual'"
              v-model="profileDraft.model"
              size="sm"
              :placeholder="modelPlaceholder"
              aria-label="模型名"
            />
            <WbSelect
              v-else
              v-model="profileDraft.model"
              :options="modelSelectOptions"
              size="sm"
              placeholder="从列表中选择模型"
              aria-label="选择模型"
            />
            <WbButton size="sm" variant="glass" :loading="fetchingModels" @click="fetchModelList">
              <template #icon><WbIcon name="refresh" :size="13" /></template>
              获取模型
            </WbButton>
          </div>
          <small class="profile-form__hint">
            <template v-if="modelMode === 'list'">
              已从接口获取 {{ modelOptions.length }} 个模型，
              <button class="profile-form__mode" type="button" @click="modelMode = 'manual'">
                切换为手动填写
              </button>
            </template>
            <template v-else>也可以先填 Key 再点「获取模型」，从接口返回的列表中选择。</template>
          </small>
        </div>
        <label class="profile-form__field">
          <span>向量模型（可选）</span>
          <WbInput
            v-model="profileDraft.embeddingModel"
            size="sm"
            placeholder="如：doubao-embedding；留空则不做语义检索"
            aria-label="向量模型"
          />
          <small class="profile-form__hint">
            配置后 AI 检索笔记时会在关键词之外叠加语义匹配（意思相近也能命中）；走同一供应商的接口与
            Key。
          </small>
        </label>
        <label class="profile-form__field">
          <span>API Key</span>
          <WbInput
            v-model="profileDraft.apiKey"
            size="sm"
            type="password"
            autocomplete="off"
            placeholder="sk-…"
          />
        </label>
      </div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="savingProfile" @click="saveProfile">保存</WbButton>
      </template>
    </WbModal>

    <OffworkSettingsModal v-model="offworkModalOpen" />
  </div>
</template>

<style scoped lang="less">
/* ---- 已允许读取的地址 ---- */
.set-sub {
  margin-top: @space-4;
  padding-top: @space-3;
  border-top: 1px solid var(--wb-glass-border-soft);
}

/* ---- AI 供应商档案 ---- */
.profile-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.profile {
  display: flex;
  align-items: center;
  gap: 8px;

  padding: 8px 10px;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);

  transition: border-color @dur-fast @ease-out;

  &.is-active {
    border-color: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
  }
}

.profile__main {
  flex: 1;
  min-width: 0;

  display: flex;
  flex-direction: column;
  gap: 2px;

  text-align: left;

  .focus-ring();
}

.profile__name {
  display: flex;
  align-items: center;
  gap: 6px;

  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.profile__meta {
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .truncate();
}

.profile__acts {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.profile__key {
  font-size: 10.5px;
  color: var(--wb-color-text-3);

  &.is-set {
    color: var(--wb-color-success);
  }
}

.profile-act {
  padding: 3px 6px;
  border-radius: 6px;

  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.profile-act--danger:hover {
  color: var(--wb-color-danger);
  background: color-mix(in srgb, var(--wb-color-danger) 12%, transparent);
}

.profile-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.profile-form__field {
  display: flex;
  flex-direction: column;
  gap: 5px;

  > span {
    font-size: 12px;
    color: var(--wb-color-text-2);
  }
}

/* 字段下方的说明文字 */
.profile-form__hint {
  display: block;
  font-size: 12px;
  line-height: 1.5;
  color: var(--wb-color-text-3);
}

/* 模型行：输入/选择控件 + 「获取模型」按钮 */
.profile-form__model {
  display: flex;
  align-items: center;
  gap: @space-2;

  > .wb-select,
  > .wb-input {
    flex: 1;
    min-width: 0;
  }
}

/* 提示文字里的行内文字按钮（切换手动填写） */
.profile-form__mode {
  padding: 0;
  font: inherit;
  color: var(--wb-color-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;

  &:hover {
    opacity: 0.8;
  }
}

.set-sub__head {
  display: flex;
  align-items: center;
  gap: 7px;

  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.set-sub__count {
  padding: 1px 7px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  font-weight: 400;
  color: var(--wb-color-text-3);

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
}

.set-sub__empty {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.approval-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.approval {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 6px 10px;
  border-radius: @radius-md;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.approval__url {
  flex: 1;
  min-width: 0;

  font-size: 11.5px;
  color: var(--wb-color-text-2);
}

.approval__time {
  flex: none;
  font-size: 10.5px;
  color: var(--wb-color-text-3);
}

/* AI 记忆列表 */
.memory-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.memory {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 6px 10px;
  border-radius: @radius-md;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.memory__content {
  flex: 1;
  min-width: 0;

  font-size: 11.5px;
  color: var(--wb-color-text-2);
  /* 长内容截断：完整内容可在对话里让 AI 复述 */
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.memory-form {
  display: flex;
  align-items: center;
  gap: @space-2;
  margin-top: 8px;
}

/* 分类下拉固定宽；输入框吃掉剩余空间 */
.memory-form__category {
  flex: none;
  width: 88px;
}

.memory-form__input {
  flex: 1;
  min-width: 0;
}

.settings {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.saving-hint {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.set-layout {
  display: grid;
  grid-template-columns: 188px minmax(0, 1fr);
  gap: var(--wb-content-gap);
  align-items: start;
}

/* ---- 分组导航 ---- */
.set-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;

  padding: @space-2;
  border-radius: @radius-lg;

  position: sticky;
  top: @space-4;
}

.setnav-item {
  display: flex;
  align-items: center;
  gap: 9px;

  height: 36px;
  padding: 0 11px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  text-align: left;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  }
}

.setnav-item.is-active {
  color: var(--wb-color-on-primary);
  font-weight: 600;
  background: var(--wb-gradient);
}

.set-panels {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.set-title {
  font-size: 14px;
  font-weight: 600;
}

.set-title--danger {
  color: var(--wb-color-danger);
}

/*
  卡头：标题在左、操作按钮贴最右。

  ⚠️ flex: 1 是必须的：卡头是 .wb-card__header（本身 flex）的**子项**，
  不撑满就只会占内容宽度，justify-content: space-between 无从生效 ——
  按钮会紧挨着标题而不是靠右。
*/
.card-head {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.offwork-summary {
  display: flex;
  flex-wrap: wrap;
  gap: @space-3;
  margin-top: @space-3;

  font-size: 12px;
  color: var(--wb-color-text-2);

  b {
    color: var(--wb-color-primary);
    font-variant-numeric: tabular-nums;
  }
}

.panel-hint {
  margin-top: @space-3;
  padding-top: @space-3;
  border-top: 1px solid var(--wb-glass-border-soft);

  font-size: 11.5px;
  line-height: 1.75;
  color: var(--wb-color-text-3);

  code {
    padding: 1px 5px;
    border-radius: 5px;
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

/* ---- 个人信息 ---- */

/* 身份卡：名片式预览（玻璃渐变底 + 名字 + 用户名），头像用 WbAvatar 自带光晕 */
.profile-id {
  display: flex;
  align-items: center;
  gap: @space-3;
  padding: @space-4;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

.profile-id__name {
  font-size: 15px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.profile-id__sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.profile__actions {
  display: flex;
  justify-content: flex-end;
}

.profile__input {
  width: 220px;
}

/* 隐藏的文件选择框：不可见也不占位 */
.profile__file {
  display: none;
}

/* 头像控件：可点击预览 + 操作按钮 */
.avatar-ctl {
  display: flex;
  align-items: center;
  gap: @space-3;
}

/*
 * 可点击的头像预览：外圈是品牌渐变描边环（3px），内层垫一圈表面色分隔，
 * 悬停/聚焦时浮现半透明遮罩提示「可点」—— 与全站「hover 才露出操作」的语言一致。
 */
.avatar-edit {
  position: relative;
  padding: 3px;
  border: none;
  border-radius: 50%;
  background: var(--wb-gradient);
  cursor: pointer;
  transition:
    transform @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  .focus-ring();

  &:hover:not(:disabled) {
    transform: translateY(-1px);
    box-shadow: 0 6px 16px var(--wb-glow);
  }

  &:disabled {
    cursor: default;
    opacity: 0.7;
  }

  /* 内层头像与渐变环之间垫一圈表面色，环才读得出来（scoped 可命中子组件根元素） */
  .wb-avatar {
    box-shadow: 0 0 0 2px var(--wb-color-surface-solid);
  }
}

.avatar-edit__mask {
  position: absolute;
  inset: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  border-radius: 50%;

  font-size: 10px;
  font-weight: 600;
  color: #fff;
  background: rgb(0 0 0 / 45%);
  backdrop-filter: blur(2px);

  opacity: 0;
  transition: opacity @dur-fast @ease-out;
}

.avatar-edit:hover .avatar-edit__mask,
.avatar-edit:focus-visible .avatar-edit__mask {
  opacity: 1;
}

.avatar-ctl__ops {
  display: flex;
  gap: 8px;
}

/* ---- 分段控件 ---- */
.seg {
  display: flex;
  padding: 2px;
  border-radius: @radius-pill;
  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  button {
    height: 26px;
    padding: 0 12px;
    border-radius: @radius-pill;

    font-size: 12px;
    color: var(--wb-color-text-3);
    white-space: nowrap;

    .focus-ring();

    &.is-active {
      color: var(--wb-color-text-1);
      background: var(--wb-color-surface-solid);
    }
  }
}

/* ---- 侧栏菜单开关（外观 → 侧边栏菜单）：胶囊 chip，亮起 = 显示 ---- */
.nav-toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nav-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;

  padding: 5px 12px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-text-2);
  }

  &.is-active {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

/* ---- 强调色胶囊（设计稿：色点 + 名称 + 选中勾，3 列） ---- */
.accent-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  min-width: 300px;
}

.accent-item {
  display: flex;
  align-items: center;
  gap: 8px;

  height: 34px;
  padding: 0 10px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 12px;
  color: var(--wb-color-text-2);
  white-space: nowrap;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  transition:
    border-color @dur-fast @ease-out,
    color @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }

  &.is-active {
    font-weight: 600;
    color: var(--wb-color-text-1);
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
    background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  }
}

.accent-name {
  flex: 1;
  min-width: 0;

  overflow: hidden;
  text-overflow: ellipsis;
  text-align: left;
}

.accent-check {
  flex: none;
  color: var(--wb-color-primary);
}

/*
 * 色点颜色刻意写死而不是引主题变量 —— 这排按钮的作用就是
 * 「让用户看到别的配色长什么样」，跟着当前配色走就失去意义了。
 * 色值与 theme-var.less 各套的 --wb-color-primary 一致。
 */
.accent-dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 50%;

  /* 细描边让浅色点（石墨/薄荷）在玻璃底上不隐形 */
  box-shadow: inset 0 0 0 1px rgb(0 0 0 / 8%);
}

.accent-dot--aurora {
  background: linear-gradient(135deg, #a78bfa, #5b6cff 55%, #4ade80);
}
.accent-dot--sunset {
  background: #f97316;
}
.accent-dot--mint {
  background: #06b6d4;
}
.accent-dot--ocean {
  background: #3b82f6;
}
.accent-dot--rose {
  background: #f43f5e;
}
.accent-dot--forest {
  background: #10b981;
}
.accent-dot--graphite {
  background: #64748b;
}
.accent-dot--indigo {
  background: #4f46e5;
}
.accent-dot--amber {
  background: #ea580c;
}

/* ---- 侧栏宽度滑块 ---- */
.width-ctl {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 220px;
}

.width-range {
  flex: 1;
  accent-color: var(--wb-color-primary);
}

.width-num {
  flex: none;
  min-width: 44px;

  font-size: 12px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

/* ---- 密码表单（设计稿：右侧 290px 纵向堆叠，输入框与按钮同宽） ---- */
.password-form {
  display: flex;
  flex-direction: column;
  gap: @space-2;
  width: 290px;
  max-width: 100%;
}

.password-submit {
  width: 100%;
}

/* ---------- 恢复码 ---------- */
.recovery-form {
  display: flex;
  flex-direction: column;
  gap: @space-2;

  /* 与修改密码表单同宽（290px），两张卡片右边缘对齐 */
  width: 290px;
  max-width: 100%;
}

.recovery-state {
  margin: 0;
  font-size: 12px;
  color: var(--wb-color-text-3);

  /* 未设置是「有风险」状态：用警示色区别于已设置，而不是同级灰字 */
  &.is-warning {
    color: var(--wb-color-warning);
  }
}

.recovery-actions {
  display: flex;
  gap: @space-2;
}

/* 明文展示：等宽 + 加字距，抄写时不易看串行 */
.recovery-code {
  padding: @space-3 @space-4;
  border: 1px dashed var(--wb-glass-border-soft);
  border-radius: @radius-md;

  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 1.5px;
  text-align: center;
  color: var(--wb-color-text-1);

  /* 整段可选中：一次拖选就能复制全码 */
  user-select: all;

  background: var(--wb-glass-lo);
}

/* ---- AI Key ---- */
.key-box {
  display: flex;
  align-items: center;
  gap: 7px;

  code {
    padding: 5px 10px;
    border-radius: @radius-md;
    font-size: 12px;
    color: var(--wb-color-text-2);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

/* ---- 路径列表 ---- */
.paths {
  display: flex;
  flex-direction: column;
  gap: 9px;

  > div {
    display: flex;
    align-items: baseline;
    gap: @space-3;
  }

  dt {
    flex: none;
    width: 74px;
    font-size: 12px;
    color: var(--wb-color-text-3);
  }

  dd {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;

    font-size: 12.5px;
    color: var(--wb-color-text-2);

    code {
      .truncate();
      padding: 3px 8px;
      border-radius: 7px;
      font-size: 11.5px;
      background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
    }
  }
}

/* ---- 存储占用 ---- */
.schedule-state {
  display: flex;
  align-items: center;
  gap: 8px;
}

.schedule-text {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

/* ---- 关于 · 品牌区（设计稿形态：居中 logo + 名称 + 版本 + 统计标签） ---- */
.about-brand {
  display: flex;
  flex-direction: column;
  align-items: center;

  padding: 6px 0 20px;
  text-align: center;
}

.about-logo {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  margin-bottom: 12px;
  border-radius: 18px;

  /* 与登录页同一个视觉入口：渐变底 + 同色系辉光 */
  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  box-shadow: 0 10px 26px var(--wb-glow);
}

.about-name {
  font-size: 16px;
  font-weight: 800;
  letter-spacing: 0.2px;
  color: var(--wb-color-text-1);
}

.about-sub {
  margin-top: 4px;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.about-tags {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}

.about-update {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 14px;
}

.about-update__hint {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.about-update__action,
.about-update__retry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 12px;
  border-radius: var(--wb-radius-sm);

  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
  box-shadow: 0 6px 16px var(--wb-glow-soft);
  text-decoration: none;

  .focus-ring();

  &:hover {
    filter: brightness(1.06);
  }
}

/* 存储总量：设计稿形态是大号数字 + 小号单位（一眼看到总量，分项交给下方图例） */
.storage-total {
  margin-top: 3px;

  font-size: 20px;
  font-weight: 700;
  line-height: 1.2;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.storage-unit {
  margin-left: 3px;
  font-size: 12px;
  font-weight: 400;
  color: var(--wb-color-text-3);
}

.usage-bar {
  display: flex;
  gap: 2px;

  height: 10px;
  border-radius: @radius-pill;
  overflow: hidden;

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  i {
    height: 100%;
    transition: width @dur-slow @ease-out;
  }
}

.usage-bar--database {
  background: var(--wb-color-primary);
}
.usage-bar--uploads {
  background: var(--wb-color-success);
}
.usage-bar--backups {
  background: var(--wb-color-warning);
}

.usage-legend {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 13px;

  li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--wb-color-text-2);
  }
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.dot--database {
  background: var(--wb-color-primary);
}
.dot--uploads {
  background: var(--wb-color-success);
}
.dot--backups {
  background: var(--wb-color-warning);
}

.usage-value {
  margin-left: auto;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

/* ---- 备份列表 ---- */
.backup-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.backup-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 4px;

  color: var(--wb-color-text-3);

  & + & {
    border-top: 1px solid var(--wb-glass-border-soft);
  }
}

.backup-main {
  flex: 1;
  min-width: 0;
}

.backup-name {
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.backup-meta {
  margin-top: 1px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.backup-size {
  flex: none;
  font-size: 12px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
}

/* ---- 危险区 ---- */
/* 危险区：实线边框会让它看起来像一张普通卡片，虚线才是「隔离带」的语义 */
.danger {
  border-style: dashed;
  border-color: color-mix(in srgb, var(--wb-color-danger) 35%, transparent);
}

.confirm-text {
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--wb-color-text-2);

  & + & {
    margin-top: 8px;
  }
}

/* ---- 窄屏 ---- */
.only-bp(lg, {
  .set-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .set-nav {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
  }
});
</style>
