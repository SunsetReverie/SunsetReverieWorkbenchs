<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { formatCountdown } from '@workbench/core';
import { getPlatform } from '@workbench/platform';
import { FOCUS_MINUTES } from '@workbench/shared';
import { WbButton, WbCard, WbEmpty, WbIcon, WbSegmented, WbSwitch, WbTooltip } from '@workbench/ui';
import type { Paginated, PomodoroSession, Todo } from '@workbench/shared';
import { api } from '../api/client';
import { usePomodoroStore } from '../stores/pomodoro';
import { useSettingsStore } from '../stores/settings';

const pomo = usePomodoroStore();
const settings = useSettingsStore();

/* ==================== 环形参数 ==================== */

/** 半径（与设计稿一致） */
const RING_RADIUS = 118;
/** SVG 画布尺寸（半径两侧各留 14px 给描边与光晕） */
const RING_SIZE = RING_RADIUS * 2 + 28;
/** 圆周长：进度用 dashoffset 表示 */
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/* ==================== 任务 chips ==================== */

/** 候选任务（未完成的待办） */
const todoChips = ref<Todo[]>([]);

/** 拉取候选任务 */
async function loadTodoChips(): Promise<void> {
  try {
    const result = await api.get<Paginated<Todo>>('/todos', {
      status: 'todo,doing',
      pageSize: 8,
      sort: 'createdAt',
      order: 'desc',
    });
    todoChips.value = result.list;
  } catch {
    // 任务列表拉不到不影响计时，静默降级为「只有自由专注」
    todoChips.value = [];
  }
}

onMounted(async () => {
  await Promise.all([loadTodoChips(), pomo.fetchStats('today')]);
  // 恢复上次未结束的计时（必须在设置已加载之后）
  await pomo.restore();
});

/* ==================== 展示 ==================== */

/** 阶段文案 */
const phaseLabel = computed(() => {
  const phase = pomo.progress.phase;
  if (phase === 'focus') return pomo.running ? '专注中' : '准备专注';
  return phase === 'long_break' ? '长休息' : '短休息';
});

/** 阶段角标样式：专注走主题渐变，休息走成功绿 */
const phaseClass = computed(() => (pomo.isFocus ? 'is-focus' : 'is-break'));

/** 轮次说明 */
const cycleText = computed(() => {
  const { cycleIndex, focusInCycle } = pomo.progress;
  // 专注阶段时当前这个还没完成，因此显示的是「第 M 个」而不是「已完成 M 个」
  const position = pomo.isFocus ? focusInCycle + 1 : focusInCycle;
  return `第 ${cycleIndex} 轮 · 本轮第 ${Math.min(position, pomo.config.roundsPerCycle)} 个番茄`;
});

/** 环形进度偏移 */
const ringOffset = computed(() => RING_CIRCUMFERENCE * (1 - pomo.ratio));

/** 环上显示的时间 */
const timeText = computed(() => formatCountdown(pomo.remaining));

/** 进度点 */
const dots = computed(() => {
  const total = pomo.config.roundsPerCycle;
  const filled = Math.min(pomo.progress.focusInCycle, total);
  return Array.from({ length: total }, (_, index) => index < filled);
});

/** 主按钮文案 */
const primaryText = computed(() => {
  if (!pomo.running) return '开始专注';
  return pomo.paused ? '继续' : '暂停';
});

/**
 * 主按钮：开始 / 暂停 / 继续。
 */
async function onPrimary(): Promise<void> {
  if (!pomo.running) {
    // 开始前先申请通知权限：等到计时结束时才申请，用户正忙，
    // 大概率直接点掉，之后就再也收不到提醒了
    void requestNotifyPermission();
    await pomo.startPhase();
    return;
  }
  if (pomo.paused) pomo.resume();
  else pomo.pause();
}

/**
 * 申请系统通知权限（失败不打断流程）。
 */
async function requestNotifyPermission(): Promise<void> {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission !== 'default') return;
  try {
    await Notification.requestPermission();
  } catch {
    // 非安全上下文等情况下会抛错，忽略
  }
}

/**
 * 托盘角标数字（剩余分钟；未计时为 0）。
 *
 * 取整到分钟而不是直接用秒：秒级变化会让这个 watch 每秒发一次 IPC，
 * 而托盘提示的价值在「还剩几分钟」，不在「还剩几秒」。
 */
const trayMinutes = computed(() => (pomo.running ? Math.ceil(pomo.remaining / 60) : 0));

/**
 * 桌面端：把计时状态同步给托盘。
 *
 * 放在视图层而不是 store：托盘是**桌面端能力**，而 store 要能跑在浏览器与单测里 ——
 * 那里没有桌面桥接，能力探测会自动降级成 no-op（`available: false`）。
 *
 * 两个作用：
 * - `setKeepAlive`：计时期间关窗口改为收进托盘，避免顺手关掉丢计时；
 * - `setTrayBadge`：托盘提示显示剩余分钟，收进托盘后也知道还剩多久。
 *
 * 「暂停」也算计时中：暂停只是停表，退出进程同样会丢这次会话。
 */
watch([() => pomo.running, trayMinutes], ([running, minutes]) => {
  const platform = getPlatform();
  void platform.window.setKeepAlive?.(running);
  void platform.window.setTrayBadge(running ? minutes : 0);
});

/**
 * 重置当前阶段。
 */
async function onReset(): Promise<void> {
  if (!pomo.running) {
    // 空闲时「重置」的含义就是把轮次归零
    pomo.resetCycle();
    return;
  }
  await pomo.resetPhase();
  await pomo.fetchStats('today');
}

/**
 * 跳过当前阶段。
 */
async function onSkip(): Promise<void> {
  await pomo.skip();
  await pomo.fetchStats('today');
}

/**
 * 选择关联任务。
 *
 * @param id 任务 id；null 表示自由专注
 * @param title 任务标题
 */
function pickTask(id: string | null, title: string | null): void {
  pomo.setTask(id, title);
}

/**
 * 切换统计区间。
 *
 * @param range 区间
 */
async function switchRange(range: 'today' | 'week'): Promise<void> {
  await pomo.fetchStats(range);
}

/* ==================== 专注设置（与设置页共用同一批配置项） ==================== */

/** 专注时长选项（设计稿为分段控件：25 / 45 / 60 分） */
const focusSegOptions = FOCUS_MINUTES.map((minutes) => ({
  label: `${minutes} 分`,
  value: String(minutes),
}));

/** 当前专注时长（分钟） */
const focusMinutes = computed(() => settings.data?.['pomodoro.focusMinutes'] ?? 25);

/** 写入专注时长（分段控件回调，值为字符串） */
function setFocusMinutes(value: string): void {
  void settings.setKeys({ 'pomodoro.focusMinutes': Number(value) });
}

/** 自动开始下一轮 */
const autoNext = computed(() => settings.data?.['pomodoro.autoNext'] ?? true);

/** 阶段结束提醒（设置页「番茄钟结束提醒」，设计稿叫「完成后提示音」） */
const notifyEnd = computed(() => settings.data?.['notify.pomodoroEnd'] ?? true);

/* ==================== 今日记录 ==================== */

/** 记录是否展开全部（默认只显示最近 6 条） */
const showAllRecords = ref(false);

/** 已结束的今日专注记录（进行中的那条不进历史） */
const finishedRecords = computed(() =>
  (pomo.stats?.records ?? []).filter((item) => item.phase === 'focus' && item.endedAt !== null),
);

/** 展示的记录：默认最近 6 条，「全部」展开 */
const recentRecords = computed(() =>
  showAllRecords.value ? finishedRecords.value : finishedRecords.value.slice(0, 6),
);

/**
 * 记录时间范围文案：09:20 – 09:45。
 * @param record 会话记录
 */
function recordTimeRange(record: PomodoroSession): string {
  const start = formatClock(record.startedAt);
  return record.endedAt === null ? start : `${start} – ${formatClock(record.endedAt)}`;
}

/** HH:mm 格式化 */
function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** 记录专注分钟数（向上取整，至少 1 分钟） */
function recordMinutes(record: PomodoroSession): number {
  return Math.max(1, Math.round(record.actualSeconds / 60));
}

/** 专注时长短文案：2.5h / 45m（设计稿统计卡样式） */
function formatHours(seconds: number): string {
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

/** 记录 tile 的暖色渐变（对应「番茄」的暖色系，取自设计稿） */
const TILE_GRADIENTS = [
  'linear-gradient(135deg, #ff7a6b, #f4567a)',
  'linear-gradient(135deg, #ff9d7a, #f97316)',
  'linear-gradient(135deg, #fbbf24, #f59e0b)',
  'linear-gradient(135deg, #ff7ab8, #ec4899)',
];

/** 按 id 散列取 tile 渐变，让相邻记录颜色错开 */
function tileGradientOf(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TILE_GRADIENTS[hash % TILE_GRADIENTS.length] ?? TILE_GRADIENTS[0]!;
}
</script>

<template>
  <div class="pomo">
    <header class="page-head">
      <div>
        <h1 class="page-title">番茄钟</h1>
        <p class="page-sub">专注 25 分钟 · 休息 5 分钟 · 每 4 个番茄长休息</p>
      </div>
    </header>

    <!-- 恢复计时时的一句说明：让用户知道上次那一段被怎么记了 -->
    <p v-if="pomo.restoreNotice" class="notice">
      <WbIcon name="info" :size="14" />
      <span>{{ pomo.restoreNotice }}</span>
      <button type="button" aria-label="知道了" @click="pomo.restoreNotice = null">
        <WbIcon name="close" :size="13" />
      </button>
    </p>

    <div class="pomo-layout">
      <!-- ==================== 计时器 ==================== -->
      <WbCard class="pomo-main">
        <div class="phase">
          <span class="phase-tag" :class="phaseClass">{{ phaseLabel }}</span>
          <span class="cycle">{{ cycleText }}</span>
        </div>

        <div class="ring-wrap">
          <svg
            class="ring"
            :width="RING_SIZE"
            :height="RING_SIZE"
            :viewBox="`0 0 ${RING_SIZE} ${RING_SIZE}`"
          >
            <defs>
              <linearGradient id="pomo-ring-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="var(--wb-color-primary)" />
                <stop offset="0.55" stop-color="var(--wb-color-primary-2)" />
                <stop offset="1" stop-color="var(--wb-color-primary-3)" />
              </linearGradient>
            </defs>
            <g :transform="`translate(${RING_SIZE / 2}, ${RING_SIZE / 2})`">
              <circle class="ring-track" :r="RING_RADIUS" />
              <circle
                class="ring-progress"
                :r="RING_RADIUS"
                stroke="url(#pomo-ring-grad)"
                :stroke-dasharray="RING_CIRCUMFERENCE"
                :stroke-dashoffset="ringOffset"
              />
            </g>
          </svg>

          <div class="ring-center">
            <div class="time" :class="{ 'is-paused': pomo.paused }">{{ timeText }}</div>
            <WbTooltip :content="pomo.taskLabel ?? '不关联任务'">
              <div class="task">
                {{ pomo.isFocus ? '正在专注' : '休息中' }}：{{ pomo.taskLabel ?? '不关联任务' }}
              </div>
            </WbTooltip>
          </div>
        </div>

        <div class="dots" :aria-label="`本轮已完成 ${pomo.progress.focusInCycle} 个番茄`">
          <span v-for="(on, index) in dots" :key="index" :class="{ on }" />
        </div>

        <div class="actions">
          <WbButton class="round-btn" variant="glass" aria-label="重置本阶段" @click="onReset">
            <template #icon><WbIcon name="refresh" :size="16" /></template>
          </WbButton>
          <WbButton class="go-btn" @click="onPrimary">{{ primaryText }}</WbButton>
          <WbButton class="round-btn" variant="glass" aria-label="跳过本阶段" @click="onSkip">
            <template #icon><WbIcon name="chevron-right" :size="16" /></template>
          </WbButton>
        </div>

        <!-- 关联任务（设计稿：一行 chips 居中，未关联时选「不关联任务」） -->
        <div class="chips">
          <button
            class="chip"
            :class="{ 'is-active': pomo.todoId === null }"
            type="button"
            @click="pickTask(null, null)"
          >
            不关联任务
          </button>
          <button
            v-for="todo in todoChips"
            :key="todo.id"
            class="chip"
            :class="{ 'is-active': pomo.todoId === todo.id }"
            type="button"
            @click="pickTask(todo.id, todo.title)"
          >
            {{ todo.title }}
          </button>
        </div>
      </WbCard>

      <!-- ==================== 统计 ==================== -->
      <div class="side">
        <WbCard>
          <template #header>
            <div class="card-head">
              <div>
                <div class="card-title">
                  {{ pomo.statsRange === 'today' ? '今日统计' : '近 7 天统计' }}
                </div>
                <div class="card-sub">
                  <template v-if="pomo.stats && pomo.stats.streakDays > 0">
                    连续专注 {{ pomo.stats.streakDays }} 天 🔥
                  </template>
                  <template v-else>从今天开始记录</template>
                </div>
              </div>
              <div class="seg">
                <button
                  type="button"
                  :class="{ 'is-active': pomo.statsRange === 'today' }"
                  @click="switchRange('today')"
                >
                  今日
                </button>
                <button
                  type="button"
                  :class="{ 'is-active': pomo.statsRange === 'week' }"
                  @click="switchRange('week')"
                >
                  7 天
                </button>
              </div>
            </div>
          </template>

          <div v-if="pomo.stats" class="stats">
            <div class="stat">
              <div class="stat-num">{{ pomo.stats.doneCount }}</div>
              <div class="stat-label">完成番茄</div>
            </div>
            <div class="stat">
              <div class="stat-num">{{ formatHours(pomo.stats.focusSeconds) }}</div>
              <div class="stat-label">专注时长</div>
            </div>
            <div class="stat">
              <div class="stat-num">{{ pomo.stats.completionRate }}%</div>
              <div class="stat-label">完成率</div>
            </div>
          </div>
        </WbCard>

        <!-- 专注设置：与设置页共用同一批配置项，改动立即写入 -->
        <WbCard>
          <template #header>
            <div class="card-head">
              <div>
                <div class="card-title">专注设置</div>
                <div class="card-sub">修改后下一轮生效</div>
              </div>
            </div>
          </template>

          <div class="set-row">
            <div class="set-label">专注时长</div>
            <WbSegmented
              :model-value="String(focusMinutes)"
              :options="focusSegOptions"
              size="sm"
              aria-label="专注时长"
              @update:model-value="setFocusMinutes"
            />
          </div>
          <div class="set-row">
            <div class="set-label">自动开始下一轮</div>
            <WbSwitch
              :model-value="autoNext"
              aria-label="自动开始下一轮"
              @update:model-value="settings.setKeys({ 'pomodoro.autoNext': $event })"
            />
          </div>
          <div class="set-row">
            <div class="set-label">完成后提示音</div>
            <WbSwitch
              :model-value="notifyEnd"
              aria-label="完成后提示音"
              @update:model-value="settings.setKeys({ 'notify.pomodoroEnd': $event })"
            />
          </div>
        </WbCard>

        <WbCard>
          <template #header>
            <div class="card-head">
              <div class="card-title">今日记录</div>
              <button
                v-if="finishedRecords.length > 6"
                class="card-more"
                type="button"
                @click="showAllRecords = !showAllRecords"
              >
                {{ showAllRecords ? '收起' : '全部 →' }}
              </button>
            </div>
          </template>

          <div v-if="recentRecords.length > 0" class="records">
            <div v-for="record in recentRecords" :key="record.id" class="record">
              <span class="record-tile" :style="{ background: tileGradientOf(record.id) }">
                <WbIcon name="timer" :size="15" />
              </span>
              <div class="record-main">
                <div class="record-title">
                  {{ recordTimeRange(record) }} · 专注 {{ recordMinutes(record) }} 分钟
                </div>
                <div class="record-meta">{{ record.taskLabel ?? '不关联任务' }}</div>
              </div>
              <span class="record-flag" :class="record.completed ? 'is-done' : 'is-interrupted'">
                {{ record.completed ? '+1' : '中断' }}
              </span>
            </div>
          </div>

          <WbEmpty
            v-else
            icon="timer"
            size="sm"
            title="今天还没有记录"
            description="点「开始专注」，完成后这里会出现记录。"
          />
        </WbCard>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.pomo {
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

.notice {
  display: flex;
  align-items: center;
  gap: 8px;

  padding: 9px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-warning) 12%, transparent);

  button {
    display: grid;
    place-items: center;
    margin-left: auto;
    flex: none;

    color: var(--wb-color-text-3);

    .focus-ring();

    &:hover {
      color: var(--wb-color-text-1);
    }
  }
}

.pomo-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 336px;
  gap: var(--wb-content-gap);
  align-items: start;
}

.side {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

/* ---- 计时器 ---- */
.pomo-main {
  padding: 26px 24px 30px;

  /*
   * WbCard 的默认插槽内容包在 .wb-card__body（块级流）里：
   * 在卡片根上做 flex 居中，居中的只是 body 这一个盒子，
   * body 内部仍是靠左的块级流 —— 环和按钮会偏在一边。
   * 让 body 自己成为纵向 flex 并水平居中，才是设计稿的居中版式。
   */
  :deep(.wb-card__body) {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
  }
}

.phase {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* 阶段角标：渐变胶囊（对齐设计稿 .pomo-phase-tag） */
.phase-tag {
  display: inline-flex;
  align-items: center;
  height: 26px;
  padding: 0 14px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  font-weight: 700;
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
  box-shadow: 0 3px 10px var(--wb-glow-soft);

  /* 休息阶段走成功绿，与专注的渐变区分开 */
  &.is-break {
    background: var(--wb-color-success);
    box-shadow: 0 3px 10px color-mix(in srgb, var(--wb-color-success) 35%, transparent);
  }
}

.cycle {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.ring-wrap {
  position: relative;
  width: 264px;
  height: 264px;
  margin: 22px 0 6px;
}

.ring {
  display: block;
  /* 从 12 点方向开始走 */
  transform: rotate(-90deg);
}

.ring-track {
  fill: none;
  stroke: color-mix(in srgb, var(--wb-color-text-3) 18%, transparent);
  stroke-width: 11;
}

.ring-progress {
  fill: none;
  /* 渐变描边由 SVG 内的 <linearGradient> 提供（跟随主题三色） */
  stroke-width: 11;
  stroke-linecap: round;
  filter: drop-shadow(0 0 10px var(--wb-glow-soft));
  /* 只过渡偏移量：过渡整个 stroke 会在切换主题时闪一下 */
  transition: stroke-dashoffset @dur-base linear;
}

.ring-center {
  position: absolute;
  inset: 0;

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;

  text-align: center;
}

.time {
  font-size: 56px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  letter-spacing: 1px;
  line-height: 1;
  color: var(--wb-color-text-1);

  /* 暂停时明显变淡，避免「看起来还在走」的误判 */
  &.is-paused {
    opacity: 0.45;
  }
}

.task {
  max-width: 190px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);

  .truncate();
}

/* 番茄进度点：环下方独立一行（对齐设计稿 .pomo-dots） */
.dots {
  display: flex;
  gap: 9px;
  margin: 14px 0 20px;

  span {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--wb-color-text-3) 28%, transparent);
    transition:
      background @dur-base @ease-out,
      box-shadow @dur-base @ease-out;
  }

  span.on {
    background: var(--wb-color-primary);
    box-shadow: 0 0 8px var(--wb-glow-soft);
  }
}

.actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* 圆形玻璃按钮（重置 / 跳过，对齐设计稿 48×48 圆钮） */
.round-btn {
  width: 48px;
  height: 48px;
  padding: 0;
  border-radius: 50%;
}

/* 主按钮：大号渐变胶囊（对齐设计稿 48 高 / 150 宽） */
.go-btn {
  height: 48px;
  min-width: 150px;
  border-radius: @radius-pill;
  font-size: 14.5px;
}

/* ---- 任务 chips ---- */
.chips {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: center;
  margin-top: 22px;
}

.chip {
  max-width: 220px;
  height: 32px;
  padding: 0 14px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  .truncate();
  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
    border-color: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
  }
}

.chip.is-active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

/* ---- 统计 ---- */
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;

  /* WbCard 的 header 插槽是 flex 容器，这里会被收缩成内容宽度，
     space-between 就失效了 —— 撑满后标题靠左、右侧动作（今日/7 天、全部 →）贴右 */
  width: 100%;
}

.card-title {
  font-size: 14px;
  font-weight: 600;
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.seg {
  display: flex;
  padding: 2px;
  border-radius: @radius-pill;
  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  button {
    height: 22px;
    padding: 0 9px;
    border-radius: @radius-pill;

    font-size: 11.5px;
    color: var(--wb-color-text-3);

    .focus-ring();

    &.is-active {
      color: var(--wb-color-text-1);
      background: var(--wb-color-surface-solid);
    }
  }
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 4px;
}

/* 玻璃底统计块（对齐设计稿 .pomo-stat） */
.stat {
  padding: 12px 4px;
  border-radius: 14px;
  text-align: center;
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
}

.stat-num {
  font-size: 19px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
}

.stat-label {
  margin-top: 3px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* ---- 专注设置 ---- */
.set-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-4;
  padding: 12px 0;

  & + .set-row {
    border-top: 1px solid var(--wb-glass-border-soft);
  }
}

.set-label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

/* 「全部 →」链接（对齐设计稿 .card-more） */
.card-more {
  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

/* ---- 记录（对齐设计稿：渐变 tile + 时间范围 + 任务名 + 右侧徽标） ---- */
.records {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.record {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 4px;
}

/* 暖色渐变 tile（渐变由行内样式按 id 散列给出） */
.record-tile {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  border-radius: 12px;

  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.record-main {
  flex: 1;
  min-width: 0;
}

.record-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);

  .truncate();
}

.record-meta {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .truncate();
}

/* 右侧徽标：完成 +1（绿）/ 中断（橙） */
.record-flag {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 9px;
  border-radius: @radius-pill;

  font-size: 11px;
  font-weight: 600;

  &.is-done {
    color: var(--wb-color-success);
    background: color-mix(in srgb, var(--wb-color-success) 12%, transparent);
    border: 1px solid color-mix(in srgb, var(--wb-color-success) 25%, transparent);
  }

  &.is-interrupted {
    color: var(--wb-color-warning);
    background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--wb-color-warning) 30%, transparent);
  }
}

/* ---- 窄屏 ---- */
.only-bp(lg, {
  .pomo-layout {
    grid-template-columns: minmax(0, 1fr);
  }
});

.only-bp(xs, {
  .pomo-main {
    padding: @space-5 @space-4;
  }

  .time {
    font-size: 40px;
  }

  .actions {
    flex-wrap: wrap;
    justify-content: center;
  }
});
</style>
