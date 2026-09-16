<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatCountdown, resolveDueState } from '@workbench/core';
import {
  WbAvatar,
  WbButton,
  WbCard,
  WbCheckbox,
  WbEmpty,
  WbIcon,
  WbTag,
  toast,
  type IconName,
  type Tone,
} from '@workbench/ui';
import type { Paginated, Todo, TodoStats, ToggleTodoResult, WeeklyFocus } from '@workbench/shared';
import { api } from '../api/client';
import { useAuthStore } from '../stores/auth';
import { useRouter } from 'vue-router';

const auth = useAuthStore();
const router = useRouter();

/* ==================== 时间 ==================== */

/** 当前时间（每分钟刷新；时钟显示精度到分，秒级刷新只是白白重渲染） */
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

/** 「9月15日 星期二」 */
const clockDate = computed(() =>
  now.value.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }),
);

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

/** 今日待办（最多显示 5 条，与设计稿一致） */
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

/** 加载仪表盘数据 */
async function loadDashboard(): Promise<void> {
  try {
    // 两个请求并发：串行会让「今日待办」与统计数字先后出现，视觉上抖一下
    const [list, stats] = await Promise.all([
      api.get<Paginated<Todo>>('/todos', { filter: 'today', pageSize: 5 }),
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
 * 到期状态 → 语义色。
 *
 * @param todo 待办
 * @returns 标签色
 */
function dueTone(todo: Todo): Tone {
  const kind = resolveDueState(todo.dueAt, now.value.getTime(), todo.status).kind;
  if (kind === 'overdue') return 'red';
  if (kind === 'today') return 'orange';
  return 'default';
}

/* ==================== 快捷入口 ==================== */

/** 快捷入口项 */
interface QuickEntry {
  key: string;
  label: string;
  icon: IconName;
  /** 图标底色（对应设计稿的 qi-* 七色） */
  tint: string;
  /** 已实现模块的路由；未实现则为空 */
  to?: string;
}

/**
 * 七个快捷入口。
 *
 * 未实现的模块**保留原样而不置灰**：这是首页，置灰会让页面看起来残破；
 * 点击时给一条明确的 toast 说明它还在规划中，比一个哑掉的按钮诚实。
 */
const QUICK_ENTRIES: QuickEntry[] = [
  {
    key: 'notes',
    label: '写笔记',
    icon: 'note',
    tint: 'linear-gradient(135deg, #a78bfa, #7c5cff)',
  },
  {
    key: 'favorites',
    label: '收藏夹',
    icon: 'star',
    tint: 'linear-gradient(135deg, #7cc4ff, #3b82f6)',
  },
  {
    key: 'files',
    label: '文件',
    icon: 'folder',
    tint: 'linear-gradient(135deg, #6ee7d7, #2dd4bf)',
  },
  {
    key: 'stats',
    label: '数据看板',
    icon: 'chart',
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
    tint: 'linear-gradient(135deg, #86efac, #22c55e)',
  },
  {
    key: 'pomodoro',
    label: '番茄钟',
    icon: 'timer',
    tint: 'linear-gradient(135deg, #ff7a6b, #f4567a)',
  },
];

/**
 * 点击快捷入口。
 *
 * @param entry 入口项
 */
function onQuickEntry(entry: QuickEntry): void {
  if (entry.to) {
    void router.push(entry.to);
    return;
  }
  toast.info(`「${entry.label}」模块还在规划中`);
}

/* ==================== 生命周期 ==================== */

onMounted(() => {
  void loadDashboard();
  clockTimer = window.setInterval(() => {
    now.value = new Date();
  }, 60_000);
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
        <WbAvatar :text="auth.user?.avatarText || 'X'" size="lg" />

        <div class="hero__text">
          <div class="hero__greet">
            {{ greeting }}，{{ auth.user?.displayName || '本地用户' }} {{ greetingEmoji }}
          </div>
          <div class="hero__sub">
            <template v-if="todoStats">
              今天有 {{ todoStats.counts.today }} 个待办、{{ todoStats.counts.overdue }}
              个已逾期，保持专注，稳步推进 →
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
        <div class="clock__time">{{ clockTime }}</div>
        <div class="clock__date">{{ clockDate }}</div>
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
            <WbTag v-if="dueLabel(todo)" size="sm" :tone="dueTone(todo)">
              {{ dueLabel(todo) }}
            </WbTag>
          </div>
        </li>
      </ul>
    </WbCard>

    <WbCard class="dash__quick">
      <template #header>
        <div class="card-head">
          <div class="card-title">快捷入口</div>
        </div>
      </template>

      <div class="quick-grid">
        <button
          v-for="entry in QUICK_ENTRIES"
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
    </WbCard>

    <!-- ==================== 第三行 ==================== -->
    <WbCard class="dash__notes">
      <template #header>
        <div class="card-head">
          <div>
            <div class="card-title">最近笔记</div>
            <div class="card-sub">笔记模块尚未接入</div>
          </div>
        </div>
      </template>

      <WbEmpty
        size="sm"
        icon="note"
        title="还没有笔记数据"
        description="笔记模块（含 Markdown 编辑器与全文检索）计划在下一阶段实现，届时这里会自动显示最近编辑的几篇。"
      />
    </WbCard>

    <WbCard class="dash__favorites">
      <template #header>
        <div class="card-head">
          <div class="card-title">收藏精选</div>
        </div>
      </template>

      <WbEmpty
        size="sm"
        icon="star"
        title="尚未接入"
        description="收藏模块完成后显示最近添加的链接。"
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
}

.dash__quick {
  .bp-md({ grid-column: span 12; });
  .bp-xl({ grid-column: span 4; });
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

.hero {
  display: flex;
  align-items: center;
  gap: @space-4;
  flex-wrap: wrap;
}

.hero__text {
  flex: 1;
  min-width: 0;
}

.hero__greet {
  font-size: 19px;
  font-weight: 800;
  color: var(--wb-color-text-1);
}

.hero__sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.hero__actions {
  display: flex;
  align-items: center;
  gap: @space-2;
  flex-wrap: wrap;
}

/* ---- 时钟 ---- */
.clock {
  text-align: center;
}

.clock__time {
  font-size: 32px;
  font-weight: 800;
  letter-spacing: 1px;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.clock__date {
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

/* ---- 迷你日历 ---- */
.cal {
  margin-top: @space-4;
}

.cal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: @space-2;
}

.cal__title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.cal__nav {
  display: flex;
  gap: 2px;
}

.cal__btn {
  display: grid;
  place-items: center;

  width: 22px;
  height: 22px;
  border-radius: 7px;
  color: var(--wb-color-text-3);

  transition:
    color @dur-fast @ease-out,
    background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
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
  color: var(--wb-color-text-3);
}

.cal__cell {
  display: grid;
  place-items: center;

  height: 26px;
  border-radius: 8px;

  font-size: 11.5px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
}

/* 相邻月份的补位格：压暗而不是隐藏，否则网格会出现空洞 */
.cal__cell.is-out {
  color: var(--wb-color-text-3);
  opacity: 0.45;
}

.cal__cell.is-today {
  color: var(--wb-color-on-primary);
  font-weight: 700;
  background: var(--wb-gradient);
  box-shadow: 0 4px 10px var(--wb-glow);
}

/* ---- 卡片头 ---- */
.card-head {
  display: flex;
  align-items: flex-start;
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

.card-more {
  flex: none;
  font-size: 12px;
  color: var(--wb-color-text-3);
  text-decoration: none;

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
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
}

.row__dot--high {
  background: var(--wb-color-danger);
}
.row__dot--mid {
  background: var(--wb-color-warning);
}
.row__dot--low {
  background: var(--wb-color-text-3);
}

.row__side {
  flex: none;
  padding-top: 1px;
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
