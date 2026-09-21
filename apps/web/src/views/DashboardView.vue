<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { SolarDay } from 'tyme4ts';
import {
  formatCountdown,
  formatRelativeTime,
  moveItem,
  resolveDueState,
  type DueState,
} from '@workbench/core';
import {
  WbAvatar,
  WbBadge,
  WbButton,
  WbCard,
  WbCheckbox,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbModal,
  WbSwitch,
  toast,
  type IconName,
} from '@workbench/ui';
import {
  QUICK_ENTRY_KEYS,
  type Bookmark,
  type Note,
  type NoteFolderWithCount,
  type Paginated,
  type Todo,
  type TodoStats,
  type ToggleTodoResult,
  type WeeklyFocus,
} from '@workbench/shared';
import { api } from '../api/client';
import { useAuthedImage } from '../lib/authed-image';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';
import { useRouter } from 'vue-router';

const auth = useAuthStore();

/**
 * 头像地址。桌面端 `<img>` 带不了 Authorization 头，必须经 useAuthedImage
 * 带 token 取回二进制再转 object URL；加载中/失败为 null，
 * WbAvatar 会自动回退到字符头像。
 */
const avatarSrc = useAuthedImage(computed(() => auth.user?.avatarUrl ?? null));
const router = useRouter();

/* ==================== 时间 ==================== */

/** 当前时间（每秒刷新：时钟要显示秒） */
const now = ref(new Date());
let clockTimer: number | null = null;

/** 按时段问候 */
const greeting = computed(() => {
  const hour = now.value.getHours();
  if (hour < 6) return '凌晨好';
  if (hour < 12) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
});

/** 问候语后缀表情（与设计稿一致，随时间段变化） */
const greetingEmoji = computed(() => {
  const hour = now.value.getHours();
  if (hour < 6) return '🌙';
  if (hour < 12) return '☀️';
  if (hour < 18) return '🌤️';
  return '🌛';
});

/** HH:mm */
const clockTime = computed(() =>
  now.value.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }),
);

/** ss（秒单独渲染成小字，避免大字号数字每秒跳动太扎眼） */
const clockSecond = computed(() => String(now.value.getSeconds()).padStart(2, '0'));

/** 「9月15日 星期二」 */
const clockDate = computed(() =>
  now.value.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }),
);

/**
 * 农历文本：当天恰逢节气时显示节气名（如「白露」），否则显示农历日（如「八月初七」）。
 *
 * 注意 tyme4ts 的 getTerm() 返回的是「当前所处」的节气（从最近一次交节起算），
 * 不代表今天交节 —— 所以要拿节气的起始日和今天比对，相等才算节气日。
 */
const lunarText = computed(() => {
  const solar = SolarDay.fromYmd(
    now.value.getFullYear(),
    now.value.getMonth() + 1,
    now.value.getDate(),
  );

  const term = solar.getTerm();
  const termDay = term.getJulianDay().getSolarDay();
  const isTermDay =
    termDay.getYear() === solar.getYear() &&
    termDay.getMonth() === solar.getMonth() &&
    termDay.getDay() === solar.getDay();
  if (isTermDay) return term.getName();

  const lunar = solar.getLunarDay();
  return `${lunar.getLunarMonth().getName()}${lunar.getName()}`;
});

/* ==================== 迷你日历 ==================== */

/** 日历当前展示的月份（默认本月，可前后翻） */
const viewMonth = ref(new Date(now.value.getFullYear(), now.value.getMonth(), 1));

/** 周一为第一列，与设计稿一致 */
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

/** 日历单元格 */
interface CalendarCell {
  /** 日 */
  day: number;
  /** 是否属于当前展示的月份（相邻月份的补位格显示为浅色） */
  inMonth: boolean;
  /** 是否今天 */
  isToday: boolean;
}

/**
 * 生成日历网格。
 *
 * 一律补满整周（6 行 × 7 列可能多于当月天数），否则每个月的网格高度不同，
 * 会让下方的卡片在翻月时上下跳动。
 */
const calendarCells = computed<CalendarCell[]>(() => {
  const year = viewMonth.value.getFullYear();
  const month = viewMonth.value.getMonth();

  const firstWeekday = (new Date(year, month, 1).getDay() + 6) % 7; // 周一 = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const cells: CalendarCell[] = [];

  // 上月补位
  for (let offset = firstWeekday; offset > 0; offset -= 1) {
    cells.push({ day: daysInPrevMonth - offset + 1, inMonth: false, isToday: false });
  }

  const today = now.value;
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;

  // 本月
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      day,
      inMonth: true,
      isToday: isCurrentMonth && today.getDate() === day,
    });
  }

  // 下月补位，补满整周
  const remainder = cells.length % 7;
  if (remainder !== 0) {
    for (let day = 1; day <= 7 - remainder; day += 1) {
      cells.push({ day, inMonth: false, isToday: false });
    }
  }

  return cells;
});

/** 日历标题「2026年9月」 */
const calendarTitle = computed(
  () => `${viewMonth.value.getFullYear()}年${viewMonth.value.getMonth() + 1}月`,
);

/**
 * 翻月。
 *
 * @param delta -1 上月 / 1 下月
 */
function shiftMonth(delta: number): void {
  viewMonth.value = new Date(viewMonth.value.getFullYear(), viewMonth.value.getMonth() + delta, 1);
}

/* ==================== 今日待办 ==================== */

/** 今日待办（最多显示 5 条；未完成的优先，空间宽裕时带上今天完成的） */
const todayTodos = ref<Todo[]>([]);
/** 待办统计（问候语里的数字与「今日进度」都来自它） */
const todoStats = ref<TodoStats | null>(null);
/** 是否首次加载中 */
const loading = ref(true);

/**
 * 本周专注。
 *
 * 单独一个请求而不是并进 loadDashboard 的 Promise.all：
 * 番茄统计与待办互不依赖，任一失败不该连累另一个 ——
 * 早先把它们绑在一起时，待办接口一抖整页卡片都会空掉。
 */
const weekFocus = ref<WeeklyFocus | null>(null);

/** 今日已完成数 */
const todayDoneCount = computed(
  () => todayTodos.value.filter((item) => item.status === 'done').length,
);

/**
 * 副标题的警示段：逾期优先，没有逾期时报「临近截止」，两者皆无则不显示。
 *
 * 逾期是必须处理的负面状态（危险色）；临近截止（带时刻的截止、剩余 ≤ 2 小时，
 * 口径见 core 的 isDueSoon）是提醒（警告色）—— 比「0 个已逾期」更有行动价值。
 */
const todoAlert = computed<{ count: number; label: string; kind: 'danger' | 'warn' } | null>(() => {
  const counts = todoStats.value?.counts;
  if (!counts) return null;
  if (counts.overdue > 0) return { count: counts.overdue, label: '个已逾期', kind: 'danger' };
  if (counts.dueSoon > 0) return { count: counts.dueSoon, label: '个临近截止', kind: 'warn' };
  return null;
});

/** 警示数字的颜色档位：逾期危险色、临近截止警告色 */
const todoAlertClass = computed(() =>
  todoAlert.value?.kind === 'danger' ? 'hero__num hero__num--danger' : 'hero__num hero__num--warn',
);

/** 加载仪表盘数据 */
async function loadDashboard(): Promise<void> {
  try {
    // 两个请求并发：串行会让「今日待办」与统计数字先后出现，视觉上抖一下。
    // includeDoneToday：把今天完成的也带回来（服务端让它们沉底），
    // 否则勾完一条一刷新就从面板上消失，只剩「已完成 1 / 2」对不上列表
    const [list, stats] = await Promise.all([
      api.get<Paginated<Todo>>('/todos', { filter: 'today', pageSize: 5, includeDoneToday: true }),
      api.get<TodoStats>('/todos/stats'),
    ]);
    todayTodos.value = list.list;
    todoStats.value = stats;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载仪表盘失败');
  } finally {
    loading.value = false;
  }

  try {
    weekFocus.value = await api.get<WeeklyFocus>('/pomodoro/weekly');
  } catch {
    // 专注数据拿不到只影响这一张卡片，静默保留占位
  }
}

/**
 * 柱状图高度（按本周最大值归一）。
 *
 * 全周都是 0 时给 4% 的矮条而不是 0：一条完全看不见的柱子
 * 会让人以为是渲染错误，而不是「这天没有专注」。
 *
 * @param seconds 当天的专注秒数
 * @returns CSS 高度百分比
 */
function barHeight(seconds: number): string {
  const max = Math.max(...(weekFocus.value?.days ?? []).map((day) => day.focusSeconds), 0);
  if (max === 0) return '4%';
  return `${Math.max(4, Math.round((seconds / max) * 100))}%`;
}

/**
 * 本周专注的展示文本。
 *
 * @returns 形如 `3.5 h`
 */
const weekFocusHours = computed(() => {
  const seconds = weekFocus.value?.seconds ?? 0;
  if (seconds === 0) return '0';
  return (seconds / 3600).toFixed(1);
});

/* ==================== 最近笔记 / 收藏精选 ==================== */

/** 最近笔记（最多 3 条；服务端置顶优先 + 更新时间倒序，正好是「最近在写」的口径） */
const recentNotes = ref<Note[]>([]);
/** 笔记总数（卡片副标题「共 N 篇」） */
const noteTotal = ref(0);
/** 文件夹 id → 名称（meta 行展示所属文件夹；拉不到时只显示时间） */
const noteFolderNames = ref<Record<string, string>>({});
/** 收藏精选（最多 4 条；有星标显示星标，否则退回最近添加） */
const favoriteBookmarks = ref<Bookmark[]>([]);
/** 最近笔记/收藏是否加载中（区分「还没到」与「真的没有」，避免空态闪现） */
const sideLoading = ref(true);

/**
 * 加载最近笔记与收藏精选。
 *
 * 独立于 loadDashboard：这两张卡挂了不该连累今日待办，
 * 与 weekFocus 同一思路 —— 卡片之间互不拖累，失败静默降级为空态。
 *
 * @returns 无
 * @throws 不会抛出异常
 */
async function loadSideCards(): Promise<void> {
  try {
    const [notesPage, folders] = await Promise.all([
      api.get<Paginated<Note>>('/notes', { pageSize: 3 }),
      api.get<NoteFolderWithCount[]>('/note-folders'),
    ]);
    recentNotes.value = notesPage.list;
    noteTotal.value = notesPage.total;

    const names: Record<string, string> = {};
    for (const folder of folders) names[folder.id] = folder.name;
    noteFolderNames.value = names;
  } catch {
    // 笔记侧拿不到就保持空态，不打断仪表盘其余卡片
  }

  try {
    // 「精选」优先展示星标；一颗星都没有时退回最近添加 ——
    // 首页空卡片比降级内容更伤，先有内容，用户再去理解「精选」的含义
    const starred = await api.get<Paginated<Bookmark>>('/bookmarks', {
      starred: 'true',
      pageSize: 4,
    });
    favoriteBookmarks.value =
      starred.list.length > 0
        ? starred.list
        : (await api.get<Paginated<Bookmark>>('/bookmarks', { pageSize: 4 })).list;
  } catch {
    // 同上，静默降级为空态
  } finally {
    sideLoading.value = false;
  }
}

/** 色块渐变（对齐设计稿 ico-tile 的多彩底色，按行序循环取色） */
const TILE_TINTS = [
  'linear-gradient(135deg, #b473ff, #8b5cf6)',
  'linear-gradient(135deg, #6d8bff, #5b6cff)',
  'linear-gradient(135deg, #2dd4bf, #0d9488)',
  'linear-gradient(135deg, #fbbf24, #f59e0b)',
] as const;

/**
 * 按行序取色块渐变。
 *
 * @param index 行序号
 * @returns CSS background 值
 */
function tileTint(index: number): string {
  // 取模保证不越界；noUncheckedIndexedAccess 下索引仍推断为可能 undefined，兜底回第一色
  return TILE_TINTS[index % TILE_TINTS.length] ?? TILE_TINTS[0];
}

/**
 * 色块字符：取文本首个字母/数字/汉字。
 *
 * 空白与符号开头（如「# 标题」）没有辨识度，跳过取下一个；
 * 全都取不到时退回占位符，色块不至于空白。
 *
 * @param text 标题或域名
 * @returns 单个字符
 */
function tileChar(text: string): string {
  const char = [...text.trim()].find((item) => /[\p{L}\p{N}]/u.test(item));
  return (char ?? '·').toUpperCase();
}

/**
 * 笔记 meta 行：所属文件夹 · 相对时间。
 *
 * @param note 笔记
 * @returns 可直接渲染的文案
 */
function noteMeta(note: Note): string {
  const folder = note.folderId ? noteFolderNames.value[note.folderId] : '';
  return [folder, formatRelativeTime(note.updatedAt)].filter(Boolean).join(' · ');
}

/**
 * 打开笔记（笔记页支持 ?id= 直达指定一篇）。
 *
 * @param note 被点击的笔记
 * @returns 无
 */
function openNote(note: Note): void {
  void router.push({ path: '/notes', query: { id: note.id } });
}

/**
 * 取消/完成一条今日待办。
 *
 * @param todo 待办
 */
async function toggleTodo(todo: Todo): Promise<void> {
  try {
    const result = await api.post<ToggleTodoResult>(`/todos/${todo.id}/toggle`);
    const index = todayTodos.value.findIndex((item) => item.id === todo.id);
    if (index >= 0) todayTodos.value[index] = result.todo;

    // 计数要用服务端的最新值，不能在前端自己加减 —— 口径只应有一处
    todoStats.value = await api.get<TodoStats>('/todos/stats');

    if (result.warning) toast.warning(result.warning);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '更新失败');
  }
}

/**
 * 到期文案。
 *
 * @param todo 待办
 * @returns 可直接渲染的文案
 */
function dueLabel(todo: Todo): string {
  const state = resolveDueState(todo.dueAt, now.value.getTime(), todo.status);
  return state.kind === 'none' ? '' : state.label;
}

/** 优先级的中文标签 */
const PRIORITY_LABELS: Record<Todo['priority'], string> = {
  high: '高',
  mid: '中',
  low: '低',
};

/**
 * 优先级文案。
 *
 * 抽成函数而不是在模板里写对象字面量取值：模板表达式的类型推导较弱，
 * 这类查表放在 script 里能直接享受 `Record<Todo['priority'], string>` 的完整性检查。
 *
 * @param todo 待办
 * @returns 中文优先级
 */
function priorityLabel(todo: Todo): string {
  return PRIORITY_LABELS[todo.priority];
}

/**
 * 到期状态的种类（选图标与配色用）。
 *
 * @param todo 待办
 * @returns DueState 的 kind
 */
function dueKind(todo: Todo): DueState['kind'] {
  return resolveDueState(todo.dueAt, now.value.getTime(), todo.status).kind;
}

/* ==================== 快捷入口 ==================== */

/** 快捷入口 key：从契约常量派生，两处不会各写一份而跑偏 */
type QuickEntryKey = (typeof QUICK_ENTRY_KEYS)[number];

/** 快捷入口项 */
interface QuickEntry {
  key: QuickEntryKey;
  label: string;
  icon: IconName;
  /** 图标底色（对应设计稿的 qi-* 七色） */
  tint: string;
  /** 已实现模块的路由；未实现则为空 */
  to?: string;
}

/**
 * 快捷入口的全量定义（界面侧）。
 *
 * 这是**有哪些入口**的唯一出处；用户「显示哪些、什么顺序」存在设置项
 * `dashboard.quickEntries` 里（只存 key 数组）。之所以拆成两处：
 * 图标、颜色、路由是 UI 定义，改动不该触发数据迁移。
 *
 * 全部入口均已接入对应路由；`to` 仍是可选字段 —— 将来新增尚未实现的模块时
 * 可以先不给 `to`，点击会走 toast 兜底而不是抛错。
 */
const QUICK_ENTRIES: QuickEntry[] = [
  {
    key: 'notes',
    label: '写笔记',
    icon: 'note',
    // 带 ?new=1：入口叫「写笔记」，直接新建一篇而不是只打开列表
    to: '/notes?new=1',
    tint: 'linear-gradient(135deg, #a78bfa, #7c5cff)',
  },
  {
    key: 'favorites',
    label: '收藏夹',
    icon: 'star',
    to: '/bookmarks',
    tint: 'linear-gradient(135deg, #7cc4ff, #3b82f6)',
  },
  {
    key: 'files',
    label: '文件',
    icon: 'folder',
    to: '/files',
    tint: 'linear-gradient(135deg, #6ee7d7, #2dd4bf)',
  },
  {
    key: 'stats',
    label: '数据看板',
    icon: 'chart',
    to: '/stats',
    tint: 'linear-gradient(135deg, #ffc46b, #f59e0b)',
  },
  {
    key: 'ai',
    label: '问 AI',
    icon: 'ai',
    to: '/ai',
    tint: 'linear-gradient(135deg, #ff9ecb, #ec4899)',
  },
  {
    key: 'tools',
    label: '工具箱',
    icon: 'tools',
    to: '/tools',
    tint: 'linear-gradient(135deg, #86efac, #22c55e)',
  },
  {
    key: 'pomodoro',
    label: '番茄钟',
    icon: 'timer',
    to: '/pomodoro',
    tint: 'linear-gradient(135deg, #ff7a6b, #f4567a)',
  },
];

/**
 * 点击快捷入口：跳转对应模块。
 *
 * @param entry 入口项
 * @throws 不会抛出异常；入口缺 `to` 时走 toast 兜底（防御未来新增未接入的模块）
 */
function onQuickEntry(entry: QuickEntry): void {
  if (entry.to) {
    void router.push(entry.to);
    return;
  }
  toast.info(`「${entry.label}」模块还在规划中`);
}

/* ==================== 快捷入口编辑 ==================== */

const settings = useSettingsStore();

/** key → 入口定义（按 key 关联偏好与界面定义） */
const ENTRY_BY_KEY = new Map<QuickEntryKey, QuickEntry>(
  QUICK_ENTRIES.map((entry) => [entry.key, entry]),
);

/**
 * 实际展示的入口：按用户偏好（key 数组）过滤并排序。
 *
 * 偏好尚未从服务端加载时先按全量展示 —— 首页先空一块再补齐会明显闪一下。
 */
const visibleQuickEntries = computed<QuickEntry[]>(() => {
  const preferred = settings.data?.['dashboard.quickEntries'];
  if (!preferred) return QUICK_ENTRIES;

  // 偏好里出现界面不认识的 key 时直接跳过（例如降级到旧版本），
  // 而不是渲染出一个没有图标和文案的空格子
  return preferred
    .map((key) => ENTRY_BY_KEY.get(key))
    .filter((entry): entry is QuickEntry => entry !== undefined);
});

/** 编辑弹窗是否打开 */
const editorOpen = ref(false);

/** 编辑草稿：全量入口 + 显示标记，数组顺序即保存后的展示顺序 */
const draft = ref<Array<{ entry: QuickEntry; enabled: boolean }>>([]);

/**
 * 打开编辑器。
 *
 * 草稿是「已启用的按偏好顺序在前，未启用的按定义顺序补在后」——
 * 隐藏的入口也必须出现在列表里，否则用户关掉之后再也没有入口打开它。
 */
function openEditor(): void {
  const preferred = settings.data?.['dashboard.quickEntries'] ?? [...QUICK_ENTRY_KEYS];
  const enabled = new Set<string>(preferred);

  const ordered: QuickEntry[] = [
    ...preferred
      .map((key) => ENTRY_BY_KEY.get(key))
      .filter((entry): entry is QuickEntry => entry !== undefined),
    ...QUICK_ENTRIES.filter((entry) => !enabled.has(entry.key)),
  ];

  draft.value = ordered.map((entry) => ({ entry, enabled: enabled.has(entry.key) }));
  editorOpen.value = true;
}

/**
 * 把草稿里的一项上移或下移。
 *
 * 复用 core 的 `moveItem`（纯函数、越界有兜底），不再手写一遍 splice：
 * 排序语义只应有一处实现。
 *
 * @param index 当前下标
 * @param delta -1 上移 / 1 下移
 */
function moveDraft(index: number, delta: number): void {
  const target = index + delta;
  if (target < 0 || target >= draft.value.length) return;
  draft.value = moveItem(draft.value, index, target);
}

/** 保存偏好：只落 key 数组，顺序即展示顺序 */
async function saveQuickEntries(): Promise<void> {
  const keys = draft.value.filter((item) => item.enabled).map((item) => item.entry.key);
  const ok = await settings.setKeys({ 'dashboard.quickEntries': keys });

  if (!ok) {
    toast.error(settings.lastError ?? '保存快捷入口失败');
    return;
  }

  editorOpen.value = false;
  toast.success('快捷入口已更新');
}

/* ==================== 生命周期 ==================== */

onMounted(() => {
  void loadDashboard();
  void loadSideCards();
  clockTimer = window.setInterval(() => {
    now.value = new Date();
  }, 1_000);
});

onBeforeUnmount(() => {
  if (clockTimer !== null) window.clearInterval(clockTimer);
});
</script>

<template>
  <div class="dash">
    <!-- ==================== 第一行：问候 ==================== -->
    <WbCard class="dash__hero">
      <div class="hero">
        <!-- 设计稿 hero 用 52px 大头像（.avatar.lg），比通用 lg 档（44px）更大 -->
        <WbAvatar
          :src="avatarSrc ?? undefined"
          :text="auth.user?.avatarText || 'X'"
          :size="52"
          :label="auth.user?.displayName || '本地用户'"
        />

        <div class="hero__text">
          <div class="hero__greet">
            {{ greeting }}，{{ auth.user?.displayName || '本地用户' }}
            <span class="hero__emoji">{{ greetingEmoji }}</span>
          </div>
          <div class="hero__sub">
            <template v-if="todoStats">
              <!--
                数字按设计稿用强调色加粗（hero-sub 里的 <b style="color: var(--accent)">）。
                警示段逾期优先：没有逾期时报「临近截止」（口径见 todoAlert），
                比「0 个已逾期」更有行动价值；两者皆无时整段省略。
                「、」与量词前的空格都用插值拼接而不是写在文本里：
                只有数字在色块里，「个已逾期 / 个临近截止」保持正文色，
                且格式化的换行不会在渲染时多出空格。
              -->
              今天有 <b class="hero__num">{{ todoStats.counts.today }}</b> 个待办{{
                todoAlert ? '、' : ''
              }}<b v-if="todoAlert" :class="todoAlertClass">{{ todoAlert.count }}</b
              >{{ todoAlert ? ` ${todoAlert.label}` : '' }}，保持专注，稳步推进 ✦
            </template>
            <template v-else>正在读取你的待办…</template>
          </div>
        </div>

        <div class="hero__actions">
          <WbButton @click="router.push('/todos')">
            <template #icon><WbIcon name="plus" :size="15" /></template>
            新建待办
          </WbButton>
          <WbButton variant="glass" @click="router.push('/notes?new=1')">快速笔记</WbButton>
        </div>
      </div>
    </WbCard>

    <!-- ==================== 第二行：时钟 / 今日待办 / 快捷入口 ==================== -->
    <WbCard class="dash__clock">
      <div class="clock">
        <div class="clock__time">
          {{ clockTime }}<span class="clock__sec">{{ clockSecond }}</span>
        </div>
        <div class="clock__date">{{ clockDate }} · {{ lunarText }}</div>
      </div>

      <div class="cal">
        <div class="cal__head">
          <div class="cal__title">{{ calendarTitle }}</div>
          <div class="cal__nav">
            <button class="cal__btn" type="button" aria-label="上个月" @click="shiftMonth(-1)">
              <WbIcon name="chevron-left" :size="14" />
            </button>
            <button class="cal__btn" type="button" aria-label="下个月" @click="shiftMonth(1)">
              <WbIcon name="chevron-right" :size="14" />
            </button>
          </div>
        </div>

        <div class="cal__grid cal__grid--week" aria-hidden="true">
          <span v-for="label in WEEK_LABELS" :key="label">{{ label }}</span>
        </div>

        <div class="cal__grid" role="grid" aria-label="月历">
          <span
            v-for="(cell, index) in calendarCells"
            :key="index"
            class="cal__cell"
            :class="{ 'is-out': !cell.inMonth, 'is-today': cell.isToday }"
          >
            {{ cell.day }}
          </span>
        </div>
      </div>
    </WbCard>

    <WbCard class="dash__today">
      <template #header>
        <div class="card-head">
          <div>
            <div class="card-title">今日待办</div>
            <div class="card-sub">已完成 {{ todayDoneCount }} / {{ todayTodos.length }}</div>
          </div>
          <RouterLink class="card-more" to="/todos">查看全部 →</RouterLink>
        </div>
      </template>

      <div v-if="loading" class="row-list">
        <div v-for="index in 3" :key="index" class="row row--ghost" />
      </div>

      <WbEmpty
        v-else-if="todayTodos.length === 0"
        size="sm"
        icon="todo"
        title="今天没有到期的待办"
        description="可以去待办页设置今天或明天的截止时间。"
      >
        <WbButton size="sm" variant="glass" @click="router.push('/todos')">去待办页</WbButton>
      </WbEmpty>

      <ul v-else class="row-list">
        <li v-for="todo in todayTodos" :key="todo.id" class="row">
          <WbCheckbox
            :model-value="todo.status === 'done'"
            :aria-label="`标记「${todo.title}」为${todo.status === 'done' ? '未完成' : '已完成'}`"
            @update:model-value="toggleTodo(todo)"
          />

          <div class="row__body">
            <div class="row__title" :class="{ 'is-done': todo.status === 'done' }">
              {{ todo.title }}
            </div>
            <div class="row__meta">
              <span class="row__dot" :class="`row__dot--${todo.priority}`" />
              <span>{{ priorityLabel(todo) }}优先级</span>
            </div>
          </div>

          <div class="row__side">
            <!-- 已完成：设计稿在此处放绿色「已完成」标签，取代截止时间的位置 -->
            <WbBadge v-if="todo.status === 'done'" tone="green">已完成</WbBadge>
            <!-- 截止时间：设计稿是纯文字（today 橙 / overdue 红），不是胶囊 -->
            <span v-else-if="dueLabel(todo)" class="row__due" :class="`row__due--${dueKind(todo)}`">
              <WbIcon :name="dueKind(todo) === 'overdue' ? 'alert' : 'clock'" :size="12" />
              {{ dueLabel(todo) }}
            </span>
          </div>
        </li>
      </ul>
    </WbCard>

    <WbCard class="dash__quick">
      <template #header>
        <div class="card-head">
          <div class="card-title">快捷入口</div>
          <!-- 用 button 而不是设计稿的 <a>：它执行的是动作（打开弹窗），不是跳转 -->
          <button class="card-more" type="button" @click="openEditor">编辑</button>
        </div>
      </template>

      <div v-if="visibleQuickEntries.length > 0" class="quick-grid">
        <button
          v-for="entry in visibleQuickEntries"
          :key="entry.key"
          class="quick-item"
          type="button"
          :aria-label="entry.label"
          @click="onQuickEntry(entry)"
        >
          <span class="quick-ico" :style="{ background: entry.tint }">
            <WbIcon :name="entry.icon" :size="19" />
          </span>
          <span class="quick-item__label">{{ entry.label }}</span>
        </button>
      </div>

      <!-- 全部隐藏是合法状态（用户可能只想留纯净首页），给一条回来之路而不是空白 -->
      <p v-else class="quick-empty">所有入口都已隐藏，点右上角「编辑」随时加回来。</p>
    </WbCard>

    <!-- ==================== 第三行 ==================== -->
    <WbCard class="dash__notes">
      <template #header>
        <div class="card-head">
          <div>
            <div class="card-title">最近笔记</div>
            <div class="card-sub">共 {{ noteTotal }} 篇</div>
          </div>
          <RouterLink class="card-more" to="/notes">全部 →</RouterLink>
        </div>
      </template>

      <!-- 服务端已按「置顶优先 + 更新时间倒序」排好，正好是「最近在写」的口径 -->
      <ul v-if="recentNotes.length > 0" class="row-list">
        <li v-for="(note, index) in recentNotes" :key="note.id">
          <button class="row row--link" type="button" @click="openNote(note)">
            <span class="tile" :style="{ background: tileTint(index) }">{{
              tileChar(note.title)
            }}</span>
            <div class="row__body">
              <div class="row__title">{{ note.title || '未命名笔记' }}</div>
              <div class="row__meta">{{ noteMeta(note) }}</div>
            </div>
            <div class="row__side">
              <WbBadge v-if="note.isPinned" tone="pink">置顶</WbBadge>
            </div>
          </button>
        </li>
      </ul>

      <WbEmpty
        v-else-if="!sideLoading"
        size="sm"
        icon="note"
        title="还没有笔记"
        description="点右上角「全部 →」去写第一篇，写完会出现在这里。"
      />
    </WbCard>

    <WbCard class="dash__favorites">
      <template #header>
        <div class="card-head">
          <div class="card-title">收藏精选</div>
          <RouterLink class="card-more" to="/bookmarks">全部 →</RouterLink>
        </div>
      </template>

      <!-- 有星标显示星标，否则显示最近添加；整行点击直接打开原网址 -->
      <ul v-if="favoriteBookmarks.length > 0" class="row-list">
        <li v-for="(bookmark, index) in favoriteBookmarks" :key="bookmark.id">
          <a class="row row--link" :href="bookmark.url" target="_blank" rel="noopener noreferrer">
            <span class="tile" :style="{ background: tileTint(index) }">{{
              tileChar(bookmark.title || bookmark.domain)
            }}</span>
            <div class="row__body">
              <div class="row__title">{{ bookmark.title || bookmark.domain }}</div>
              <div class="row__meta">{{ bookmark.domain }}</div>
            </div>
          </a>
        </li>
      </ul>

      <WbEmpty
        v-else-if="!sideLoading"
        size="sm"
        icon="star"
        title="还没有收藏"
        description="点右上角「全部 →」添加第一个链接。"
      />
    </WbCard>

    <WbCard class="dash__focus">
      <template #header>
        <div class="card-head">
          <div>
            <div class="card-title">本周专注</div>
            <div class="card-sub">小时 · 番茄统计</div>
          </div>
        </div>
      </template>

      <div class="stat-row">
        <div class="stat-num">{{ weekFocusHours }}</div>
        <div class="stat-hint">
          小时
          <template v-if="weekFocus && weekFocus.deltaPercent !== 0">
            · 较上周
            <span :class="weekFocus.deltaPercent > 0 ? 'up' : 'down'">
              {{ weekFocus.deltaPercent > 0 ? '+' : '' }}{{ weekFocus.deltaPercent }}%
            </span>
          </template>
          <template v-else-if="!weekFocus"> · 加载中</template>
        </div>
      </div>

      <div class="bars">
        <span
          v-for="day in weekFocus?.days ?? []"
          :key="day.dateKey"
          class="bar"
          :class="{ 'bar--empty': day.focusSeconds === 0 }"
          :style="{ height: barHeight(day.focusSeconds) }"
          :title="`${day.dateKey} · ${formatCountdown(day.focusSeconds)}`"
        />
        <!-- 数据未到时占位，避免卡片高度跳动 -->
        <span v-for="index in weekFocus ? 0 : 7" :key="`ph-${index}`" class="bar bar--empty" />
      </div>
      <div class="bars__labels" aria-hidden="true">
        <span v-for="label in WEEK_LABELS" :key="label">{{ label }}</span>
      </div>
    </WbCard>

    <!-- ==================== 快捷入口编辑 ==================== -->
    <WbModal
      :model-value="editorOpen"
      title="编辑快捷入口"
      size="sm"
      @update:model-value="(visible: boolean) => !visible && (editorOpen = false)"
    >
      <p class="quick-edit__hint">开关控制是否显示，箭头调整顺序。</p>

      <ul class="quick-edit">
        <li v-for="(item, index) in draft" :key="item.entry.key" class="quick-edit__row">
          <span class="quick-ico quick-ico--sm" :style="{ background: item.entry.tint }">
            <WbIcon :name="item.entry.icon" :size="15" />
          </span>
          <span class="quick-edit__name" :class="{ 'is-off': !item.enabled }">
            {{ item.entry.label }}
          </span>

          <WbIconButton
            icon="chevron-up"
            size="sm"
            :label="`上移「${item.entry.label}」`"
            :disabled="index === 0"
            @click="moveDraft(index, -1)"
          />
          <WbIconButton
            icon="chevron-down"
            size="sm"
            :label="`下移「${item.entry.label}」`"
            :disabled="index === draft.length - 1"
            @click="moveDraft(index, 1)"
          />
          <WbSwitch v-model="item.enabled" size="sm" :label="`显示「${item.entry.label}」`" />
        </li>
      </ul>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="settings.saving" @click="saveQuickEntries">保存</WbButton>
      </template>
    </WbModal>
  </div>
</template>

<style scoped lang="less">
/* ============================================================
   仪表盘栅格
   ------------------------------------------------------------
   设计稿是 12 列栅格，卡片按 span 占位：
     hero 12
     clock 3 + 今日待办 5 + 快捷入口 4
     最近笔记 6 + 收藏精选 3 + 本周专注 3

   ⚠️ 列宽必须写 `minmax(0, 1fr)` 而不是 `1fr`：
   `1fr` 等价于 `minmax(auto, 1fr)`，列不会被压到内容的最小宽度以下，
   于是没有设 span 的卡片会按内容撑开、彼此宽度不均 ——
   整页看起来「乱」但又不报错，只能靠这条修正解决。
   ============================================================ */
.dash {
  display: grid;
  gap: var(--wb-content-gap);
  grid-template-columns: minmax(0, 1fr);

  /* ≥ MD：改 12 列栅格，卡片跨度按下面的三档映射 */
  .bp-md({
    grid-template-columns: repeat(12, minmax(0, 1fr));
  });
}

/* 三档跨度映射（对标设计稿的栅格降级行为）：
     手机  (<768)  单列，全部整行
     平板  (768~1279)  12 列 + **降级跨度**（对标设计稿的 ≤1180px 规则）
     桌面  (≥1280)     设计稿原值（3+5+4 / 6+3+3）

   为什么不用设计稿的 max-width 写法：项目的断点体系是移动优先的五个 mixin，
   两套混用会让「哪一档生效」变得难以推理。这里把设计稿的桌面优先规则
   翻译成等价的 min-width 三档。 */
.dash__hero {
  grid-column: span 1;

  .bp-md({ grid-column: span 12; });
}

.dash__clock {
  .bp-md({ grid-column: span 6; });
  .bp-xl({ grid-column: span 3; });
}

.dash__today {
  .bp-md({ grid-column: span 6; });
  .bp-xl({ grid-column: span 5; });

  /* ≥ MD：与时钟卡同排等高。列表改为「填满剩余空间 + 内部滚动」，
     flex-basis 0 让它不参与卡片的高度贡献 —— 行高由内容固定的时钟卡决定，
     待办再多也只滚动、不撑高整行（否则日历与快捷入口下方会留出大片空白）。
     手机档单列无等高，不套用：否则卡片会被压得只剩标题。 */
  .bp-md({
    display: flex;
    flex-direction: column;
    min-height: 0;

    :deep(.wb-card__body) {
      flex: 1 1 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .row-list {
      flex: 1 1 0;
      min-height: 0;
      overflow-y: auto;

      /* 隐藏滚动条但保留滚动：第 5 条露头 + 滚轮/触控板即可滚动，
         玻璃卡片里再画一根滚动条会显得脏 */
      .no-scrollbar();
    }

    /* 空状态在剩余空间里垂直居中，不顶在卡头下面 */
    :deep(.wb-empty) {
      margin: auto 0;
    }
  });
}

.dash__quick {
  .bp-md({ grid-column: span 12; });
  .bp-xl({ grid-column: span 4; });

  /* ≥ MD：与另两卡等高。条目网格吃掉剩余空间并纵向均匀分布 ——
     行被时钟卡/待办撑高时入口随之摊开，卡片底部不再留白。
     flex-basis auto 保持自然高度贡献：入口必须完整可见，不参与压缩。 */
  .bp-md({
    display: flex;
    flex-direction: column;

    :deep(.wb-card__body) {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }

    .quick-grid {
      flex: 1 1 auto;
      align-content: space-evenly;
    }
  });
}

.dash__notes {
  .bp-md({ grid-column: span 12; });
  .bp-xl({ grid-column: span 6; });
}

.dash__favorites,
.dash__focus {
  .bp-md({ grid-column: span 6; });
  .bp-xl({ grid-column: span 3; });
}

/* 尺寸取自设计稿 .hero：gap 22；
   内边距沿用 WbCard 的通用卡片内边距 —— 全站卡片统一，hero 不特殊化 */
.hero {
  display: flex;
  align-items: center;
  gap: 22px;
  flex-wrap: wrap;
}

.hero__text {
  flex: 1;
  min-width: 0;
}

/* 设计稿 .hero-greet：21px / 800 / 0.3px 字距 */
.hero__greet {
  font-size: 21px;
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
}

/* 表情比正文大一号（设计稿内联 26px） */
.hero__emoji {
  font-size: 26px;
}

.hero__sub {
  margin-top: 4px;
  font-size: 13px;
  color: var(--wb-color-text-2);
}

/* 副标题里的数字：强调色加粗（设计稿 <b style="color: var(--accent)">） */
.hero__num {
  color: var(--wb-color-primary);
  font-weight: 700;
}

/* 逾期是警示语义，用危险色而不是配色强调色 */
.hero__num--danger {
  color: var(--wb-color-danger);
}

/* 临近截止是提醒语义：警告色，介于强调色与危险色之间 */
.hero__num--warn {
  color: var(--wb-color-warning);
}

.hero__actions {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* ---- 时钟 ---- */
.clock {
  text-align: center;
}

/* 设计稿 .clock-time：40px 渐变文字（background-clip: text，随配色联动） */
.clock__time {
  font-size: 40px;
  font-weight: 800;
  letter-spacing: 1px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;

  background: var(--wb-gradient);
  background-clip: text;
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

/* 秒：小一号、比主时间淡一档。
   不设自己的颜色 —— 父元素的渐变文字裁剪（text-fill-color: transparent）
   会延伸到秒的文字上，秒天然取到同一渐变，再用透明度做出「同色更淡」的层次 */
.clock__sec {
  margin-left: 4px;
  font-size: 0.55em;
  font-weight: 700;
  opacity: 0.5;
}

.clock__date {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

/* ---- 迷你日历（规格取自设计稿 .cal 系列） ---- */
.cal {
  margin-top: 12px;
}

.cal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 6px;
  padding: 0 2px;
}

.cal__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.cal__nav {
  display: flex;
  gap: 4px;
}

.cal__btn {
  display: grid;
  place-items: center;

  width: 24px;
  height: 24px;
  border-radius: 8px;
  color: var(--wb-color-text-3);

  transition:
    color @dur-fast @ease-out,
    background @dur-fast @ease-out;

  .focus-ring();

  /* 设计稿 hover：文字变强调色 + 半透明白底 */
  &:hover {
    color: var(--wb-color-primary);
    background: color-mix(in srgb, #fff 32%, transparent);
  }
}

.cal__grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 2px;
}

.cal__grid--week span {
  height: 22px;
  display: grid;
  place-items: center;

  font-size: 10.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);
}

.cal__cell {
  display: grid;
  place-items: center;

  height: 29px;
  border-radius: 10px;

  font-size: 12px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;

  transition: background @dur-fast @ease-out;

  &:not(.is-today):hover {
    background: color-mix(in srgb, #fff 32%, transparent);
  }
}

/* 相邻月份的补位格：压暗而不是隐藏，否则网格会出现空洞 */
.cal__cell.is-out {
  color: var(--wb-color-text-3);
  opacity: 0.42;
}

.cal__cell.is-today {
  color: var(--wb-color-on-primary);
  font-weight: 800;
  background: var(--wb-gradient);
  box-shadow: 0 4px 10px var(--wb-glow);
}

/* ---- 卡片头 ---- */
/* 对齐设计稿 .card-head：两端对齐 + 垂直居中。
   ⚠️ flex: 1 必须加 —— WbCard 的 .wb-card__header 本身是 flex 容器，
   本元素作为子项默认按内容收缩，不撑满的话内部 space-between 不会生效，
   「查看全部」会贴着标题而不是顶到卡片右缘 */
.card-head {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
}

.card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/* 同一处样式服务两种元素：今日待办是 RouterLink（跳转），
   快捷入口是 button（打开弹窗）—— button 的默认外观必须在这里抹平 */
.card-more {
  flex: none;
  padding: 0;
  border: 0;

  font-family: inherit;
  font-size: 12px;
  color: var(--wb-color-text-3);
  text-decoration: none;
  background: none;
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

/* ---- 行列表 ---- */
.row-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  list-style: none;
}

.row {
  display: flex;
  align-items: flex-start;
  gap: @space-3;

  padding: 9px 11px;
  border-radius: 14px;

  transition: background @dur-fast @ease-out;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-surface-solid) 40%, transparent);
  }
}

/* 骨架占位：只占高度，不画内容 */
.row--ghost {
  height: 44px;
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
}

/* 色块：设计稿 .ico-tile —— 36px 渐变方块 + 白色首字 */
.tile {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 10px;

  color: #fff;
  font-size: 15px;
  font-weight: 600;
}

/* 可点击行（笔记跳详情 / 收藏开外链）：抹掉按钮与链接的默认外观，
   悬停反馈沿用 .row 的背景过渡 */
.row--link {
  width: 100%;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.row__body {
  flex: 1;
  min-width: 0;
}

.row__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
  line-height: 1.45;
  word-break: break-word;
}

.row__title.is-done {
  color: var(--wb-color-text-3);
  text-decoration: line-through;
}

.row__meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;

  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.row__dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

/* 档位色与待办列表的 task__dot 同源：渐变 + 同色辉光（对齐设计稿的 .dot） */
.row__dot--high {
  background: linear-gradient(135deg, var(--wb-color-danger), #ec4899);
  box-shadow: 0 0 8px rgba(244, 86, 122, 0.6);
}
.row__dot--mid {
  background: linear-gradient(135deg, var(--wb-color-warning), #f5c15c);
  box-shadow: 0 0 8px rgba(247, 169, 74, 0.55);
}
.row__dot--low {
  background: linear-gradient(135deg, var(--wb-color-success), #3ed6a7);
  box-shadow: 0 0 8px rgba(15, 185, 129, 0.5);
}

.row__side {
  flex: none;
  padding-top: 1px;
}

/* 截止时间：纯文字（today 橙色加粗 / overdue 红色加粗），与待办列表的 task__due 同规则 */
.row__due {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.row__due--today {
  color: var(--wb-color-warning);
  font-weight: 600;
}

.row__due--overdue {
  color: var(--wb-color-danger);
  font-weight: 600;
}

/* ---- 快捷入口 ---- */
.quick-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.quick-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;

  padding: 13px 6px 11px;
  border-radius: 16px;

  font-size: 12px;
  color: var(--wb-color-text-2);

  transition:
    background @dur-fast @ease-out,
    transform @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-surface-solid) 46%, transparent);
    transform: translateY(-2px);
  }
}

.quick-ico {
  display: grid;
  place-items: center;

  width: 42px;
  height: 42px;
  border-radius: 14px;

  /* 图标块是彩色实底，白色图标才有足够对比度 */
  color: #fff;
  box-shadow: 0 6px 16px rgb(0 0 0 / 12%);
}

.quick-item__label {
  .truncate();
}

/* 全部隐藏时的提示：这里不该是一片空白，否则用户会以为卡片坏了 */
.quick-empty {
  margin: 0;
  padding: @space-4 0;
  text-align: center;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

/* ---- 快捷入口编辑弹窗 ---- */
.quick-edit__hint {
  margin: 0 0 @space-3;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.quick-edit {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.quick-edit__row {
  display: flex;
  align-items: center;
  gap: @space-2;
  padding: 6px 4px;
  border-radius: 12px;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-surface-solid) 40%, transparent);
  }
}

/* 弹窗里的图标块比首页小一号，避免列表行被撑高 */
.quick-ico--sm {
  width: 30px;
  height: 30px;
  border-radius: 10px;
  box-shadow: none;
}

.quick-edit__name {
  flex: 1;
  min-width: 0;

  font-size: 13px;
  color: var(--wb-color-text-1);

  /* 关掉的项压暗但仍然可读：用户要能认出自己关了哪个 */
  .truncate();
  &.is-off {
    color: var(--wb-color-text-3);
  }
}

/* ---- 本周专注 ---- */
.stat-row {
  display: flex;
  align-items: baseline;
  gap: @space-2;
}

.stat-num {
  font-size: 30px;
  font-weight: 800;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.stat-hint {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/* 环比：涨用绿、跌用红。刻意不用主色 —— 主色会随配色主题变，
   而「涨/跌」的语义色必须稳定 */
.stat-hint .up {
  color: var(--wb-color-success);
}

.stat-hint .down {
  color: var(--wb-color-danger);
}

.bars {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  align-items: end;
  gap: 6px;

  height: 58px;
  margin-top: @space-3;
}

.bar {
  border-radius: 6px 6px 3px 3px;
  background: var(--wb-gradient);
}

/* 无数据时给一个可见的基线，否则卡片下半部分是纯空白 */
.bar--empty {
  height: 4px;
  opacity: 0.35;
}

.bars__labels {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
  margin-top: 5px;

  span {
    text-align: center;
    font-size: 10.5px;
    color: var(--wb-color-text-3);
  }
}

/* ---- 触控档：快捷入口改两列，按钮撑满 ---- */
.only-bp(xs, {
  .quick-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .hero__actions {
    width: 100%;
  }
});
</style>
