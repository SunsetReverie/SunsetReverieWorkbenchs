<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { formatBytes, formatRelativeTime } from '@workbench/core';
import {
  ACCENT_DESCRIPTORS,
  AHEAD_MINUTES,
  AUTO_LOCK_MINUTES,
  FOCUS_MINUTES,
  LONG_BREAK_MINUTES,
  SESSION_DAYS,
  SHORT_BREAK_MINUTES,
  type AccentKey,
  type GlassLevel,
  type ThemeMode,
} from '@workbench/shared';
import type { BackupEntry, ResetDataResult, SystemInfo } from '@workbench/shared';
import {
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbSwitch,
  WbTag,
  toast,
  useThemeStore,
} from '@workbench/ui';
import { api } from '../api/client';
import { useSettingsStore } from '../stores/settings';
import { useAiStore } from '../stores/ai';
import SettingRow from '../components/SettingRow.vue';

const route = useRoute();
const settings = useSettingsStore();
const ai = useAiStore();
const theme = useThemeStore();

/* ==================== 面板导航 ==================== */

/** 面板定义 */
const PANELS = [
  { key: 'appearance', label: '外观', icon: 'palette' },
  { key: 'security', label: '账户与安全', icon: 'lock' },
  { key: 'pomodoro', label: '番茄钟', icon: 'timer' },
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

/* ==================== 主题 ==================== */

/** 主题模式选项 */
const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
  { value: 'auto', label: '跟随系统' },
];

/** 自动锁定文案（键取自契约常量，漏一个值会直接编译报错） */
const AUTO_LOCK_LABELS: Record<(typeof AUTO_LOCK_MINUTES)[number], string> = {
  0: '从不',
  15: '15 分钟',
  60: '1 小时',
};

/** 登录有效期文案 */
const SESSION_DAYS_LABELS: Record<(typeof SESSION_DAYS)[number], string> = {
  0: '关闭浏览器即失效',
  7: '7 天',
  30: '30 天',
};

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

/** 玻璃浓度选项 */
const GLASS_OPTIONS: Array<{ value: GlassLevel; label: string }> = [
  { value: 'light', label: '轻盈' },
  { value: 'standard', label: '标准' },
  { value: 'rich', label: '浓郁' },
];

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
        <!-- ==================== 外观 ==================== -->
        <WbCard v-if="active === 'appearance'">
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

          <SettingRow label="强调色" desc="渐变 · 纯色 · 素底共 9 套，点击立即生效并记住">
            <div class="swatches">
              <button
                v-for="accent in ACCENT_DESCRIPTORS"
                :key="accent.key"
                class="swatch"
                :class="[`swatch--${accent.key}`, { 'is-active': theme.accent === accent.key }]"
                type="button"
                :title="accent.label"
                :aria-label="accent.label"
                :aria-pressed="theme.accent === accent.key"
                @click="theme.setAccent(accent.key as AccentKey)"
              />
            </div>
          </SettingRow>

          <SettingRow label="玻璃材质浓度" desc="调整全站 backdrop-filter 模糊半径，即时预览">
            <div class="seg">
              <button
                v-for="option in GLASS_OPTIONS"
                :key="option.value"
                type="button"
                :class="{ 'is-active': theme.glass === option.value }"
                @click="theme.setGlass(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </SettingRow>
        </WbCard>

        <!-- ==================== 账户与安全 ==================== -->
        <WbCard v-else-if="active === 'security'">
          <template #header><div class="set-title">账户与安全</div></template>

          <SettingRow
            label="修改密码"
            desc="至少 8 位且同时包含字母与数字。修改后其它设备的登录会立即失效。"
            stacked
          >
            <div class="password-form">
              <WbInput
                v-model="currentPassword"
                type="password"
                size="sm"
                placeholder="当前密码"
                aria-label="当前密码"
              />
              <WbInput
                v-model="newPassword"
                type="password"
                size="sm"
                placeholder="新密码"
                aria-label="新密码"
              />
              <WbButton size="sm" :loading="changingPassword" @click="changePassword">
                修改
              </WbButton>
            </div>
          </SettingRow>

          <SettingRow label="自动锁定" desc="无操作后锁定工作台，需输入密码解锁">
            <select
              :value="valueOf('security.autoLockMinutes', 15)"
              aria-label="自动锁定时间"
              @change="
                write(
                  'security.autoLockMinutes',
                  Number(($event.target as HTMLSelectElement).value),
                )
              "
            >
              <option v-for="value in AUTO_LOCK_MINUTES" :key="value" :value="value">
                {{ AUTO_LOCK_LABELS[value] }}
              </option>
            </select>
          </SettingRow>

          <SettingRow label="登录有效期" desc="勾选「记住我」时会话的保持时长">
            <select
              :value="valueOf('security.sessionDays', 30)"
              aria-label="登录有效期"
              @change="
                write('security.sessionDays', Number(($event.target as HTMLSelectElement).value))
              "
            >
              <option v-for="value in SESSION_DAYS" :key="value" :value="value">
                {{ SESSION_DAYS_LABELS[value] }}
              </option>
            </select>
          </SettingRow>
        </WbCard>

        <!-- ==================== 番茄钟 ==================== -->
        <WbCard v-else-if="active === 'pomodoro'">
          <template #header><div class="set-title">番茄钟</div></template>

          <SettingRow label="专注时长" desc="每完成一个专注算一个番茄">
            <select
              :value="valueOf('pomodoro.focusMinutes', 25)"
              aria-label="专注时长"
              @change="
                write('pomodoro.focusMinutes', Number(($event.target as HTMLSelectElement).value))
              "
            >
              <option v-for="value in FOCUS_MINUTES" :key="value" :value="value">
                {{ FOCUS_LABELS[value] }}
              </option>
            </select>
          </SettingRow>

          <SettingRow label="短休息" desc="每个番茄之后的休息时长">
            <select
              :value="valueOf('pomodoro.shortBreakMinutes', 5)"
              aria-label="短休息时长"
              @change="
                write(
                  'pomodoro.shortBreakMinutes',
                  Number(($event.target as HTMLSelectElement).value),
                )
              "
            >
              <option v-for="value in SHORT_BREAK_MINUTES" :key="value" :value="value">
                {{ SHORT_BREAK_LABELS[value] }}
              </option>
            </select>
          </SettingRow>

          <SettingRow label="长休息" desc="一轮结束后的休息时长">
            <select
              :value="valueOf('pomodoro.longBreakMinutes', 15)"
              aria-label="长休息时长"
              @change="
                write(
                  'pomodoro.longBreakMinutes',
                  Number(($event.target as HTMLSelectElement).value),
                )
              "
            >
              <option v-for="value in LONG_BREAK_MINUTES" :key="value" :value="value">
                {{ LONG_BREAK_LABELS[value] }}
              </option>
            </select>
          </SettingRow>

          <SettingRow label="每轮番茄数" desc="完成这么多个专注后进入长休息">
            <select
              :value="valueOf('pomodoro.roundsPerCycle', 4)"
              aria-label="每轮番茄数"
              @change="
                write('pomodoro.roundsPerCycle', Number(($event.target as HTMLSelectElement).value))
              "
            >
              <option v-for="count in [2, 3, 4, 5, 6, 8]" :key="count" :value="count">
                {{ count }} 个
              </option>
            </select>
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

        <!-- ==================== AI 助手 ==================== -->
        <WbCard v-else-if="active === 'ai'">
          <template #header><div class="set-title">AI 助手</div></template>

          <SettingRow label="API 提供商" desc="兼容 OpenAI 接口规范的服务均可接入">
            <select
              :value="valueOf('ai.provider', 'deepseek')"
              aria-label="API 提供商"
              @change="write('ai.provider', ($event.target as HTMLSelectElement).value)"
            >
              <option value="deepseek">DeepSeek</option>
              <option value="openai">OpenAI</option>
              <option value="custom">自定义（兼容 OpenAI）</option>
            </select>
          </SettingRow>

          <SettingRow label="默认模型" desc="对话与快捷指令使用的模型名">
            <input
              type="text"
              :value="valueOf('ai.model', 'deepseek-chat')"
              placeholder="deepseek-chat"
              aria-label="默认模型"
              @change="write('ai.model', ($event.target as HTMLInputElement).value)"
            />
          </SettingRow>

          <SettingRow label="API Key" desc="Key 只保存在服务端 .env，界面永远拿不到明文">
            <div class="key-box">
              <code>{{ systemInfo?.aiApiKeyMasked ?? '…' }}</code>
              <WbTag v-if="systemInfo?.aiApiKeyMasked === '(未配置)'" tone="orange" size="sm">
                未配置
              </WbTag>
            </div>
          </SettingRow>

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
            <select
              :value="valueOf('notify.aheadMinutes', 30)"
              aria-label="提前提醒时间"
              @change="
                write('notify.aheadMinutes', Number(($event.target as HTMLSelectElement).value))
              "
            >
              <option v-for="value in AHEAD_MINUTES" :key="value" :value="value">
                {{ AHEAD_LABELS[value] }}
              </option>
            </select>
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
                  <div class="card-sub">共 {{ formatBytes(totalBytes) }}</div>
                </div>
                <WbButton size="sm" :loading="backingUp" @click="runBackup">
                  <template #icon><WbIcon name="download" :size="14" /></template>
                  立即备份
                </WbButton>
              </div>
            </template>

            <div class="usage-bar" role="img" aria-label="存储占用构成">
              <i
                v-for="segment in storageSegments"
                :key="segment.key"
                :class="`usage-bar--${segment.key}`"
                :style="{ width: `${segment.percent}%` }"
                :title="`${segment.label}：${formatBytes(segment.bytes)}`"
              />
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

            <SettingRow label="备份频率" desc="自动备份的执行间隔">
              <select
                :value="valueOf('backup.frequency', 'daily')"
                aria-label="备份频率"
                @change="
                  writeAndRefresh('backup.frequency', ($event.target as HTMLSelectElement).value)
                "
              >
                <option value="daily">每天</option>
                <option value="weekly">每周</option>
              </select>
            </SettingRow>

            <SettingRow label="保留份数" desc="超出后会清理最旧的备份">
              <select
                :value="valueOf('backup.keepCount', 10)"
                aria-label="保留份数"
                @change="
                  write('backup.keepCount', Number(($event.target as HTMLSelectElement).value))
                "
              >
                <option v-for="count in [3, 5, 10, 20, 30]" :key="count" :value="count">
                  {{ count }} 份
                </option>
              </select>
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
            <template #header><div class="set-title set-title--danger">危险操作</div></template>

            <SettingRow
              label="清空全部数据"
              desc="删除所有待办、笔记、收藏、附件与专注记录。执行前会强制自动备份一次，用户与设置会保留。"
            >
              <WbButton size="sm" variant="danger" @click="resetOpen = true">清空数据</WbButton>
            </SettingRow>
          </WbCard>
        </template>

        <!-- ==================== 关于 ==================== -->
        <WbCard v-else>
          <template #header><div class="set-title">关于</div></template>

          <dl class="paths">
            <div>
              <dt>版本</dt>
              <dd>0.1.0（Phase 1）</dd>
            </div>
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

          <p class="panel-hint">
            只监听 127.0.0.1 是刻意的：若改成 0.0.0.0，同一 Wi-Fi 下任何人都能访问你的全部数据。
          </p>
        </WbCard>
      </div>
    </div>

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
  </div>
</template>

<style scoped lang="less">
/* ---- 已允许读取的地址 ---- */
.set-sub {
  margin-top: @space-4;
  padding-top: @space-3;
  border-top: 1px solid var(--wb-glass-border-soft);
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

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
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

/* ---- 配色色板 ---- */
.swatches {
  display: grid;
  grid-template-columns: repeat(5, 22px);
  gap: 7px;
}

.swatch {
  width: 22px;
  height: 22px;
  border-radius: 50%;

  border: 2px solid transparent;
  background: var(--wb-swatch-gradient);

  .focus-ring();

  &.is-active {
    border-color: var(--wb-color-text-1);
    /* 内白环让选中态在任何配色下都看得见 */
    box-shadow: inset 0 0 0 2px var(--wb-color-surface-solid);
  }
}

/*
 * 色板的颜色刻意写死而不是引主题变量 —— 这排按钮的作用就是
 * 「让用户看到别的配色长什么样」，跟着当前配色走就失去意义了。
 */
.swatch--aurora {
  --wb-swatch-gradient: linear-gradient(135deg, #a78bfa, #7c5cff, #4ade80);
}
.swatch--sunset {
  --wb-swatch-gradient: linear-gradient(135deg, #ffb26b, #ff7a6b, #f4567a);
}
.swatch--mint {
  --wb-swatch-gradient: linear-gradient(135deg, #6ee7d7, #2dd4bf, #22c55e);
}
.swatch--ocean {
  --wb-swatch-gradient: linear-gradient(135deg, #7cc4ff, #3b82f6);
}
.swatch--rose {
  --wb-swatch-gradient: linear-gradient(135deg, #ff9ecb, #ec4899);
}
.swatch--forest {
  --wb-swatch-gradient: linear-gradient(135deg, #86efac, #16a34a);
}
.swatch--indigo {
  --wb-swatch-gradient: linear-gradient(135deg, #c4b5fd, #8b5cf6);
}
.swatch--amber {
  --wb-swatch-gradient: linear-gradient(135deg, #ffd27a, #f59e0b);
}
.swatch--graphite {
  --wb-swatch-gradient: linear-gradient(135deg, #cbd5e1, #64748b);
}

/* ---- 密码表单 ---- */
.password-form {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: @space-2;
  align-items: center;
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
.danger {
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

  .password-form {
    grid-template-columns: 1fr;
  }
});
</style>
