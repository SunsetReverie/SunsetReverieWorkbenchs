<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { formatCountdown, formatRelativeTime } from '@workbench/core';
import { WbButton, WbCard, WbEmpty, WbIcon, WbTag } from '@workbench/ui';
import type { Paginated, Todo } from '@workbench/shared';
import { api } from '../api/client';
import { usePomodoroStore } from '../stores/pomodoro';

const pomo = usePomodoroStore();

/* ==================== 环形参数 ==================== */

/** 半径（与设计稿一致） */
const RING_RADIUS = 118;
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

/** 阶段角标配色 */
const phaseTone = computed<'purple' | 'green'>(() => (pomo.isFocus ? 'purple' : 'green'));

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

/** 今日记录（只取最近若干条，避免侧栏无限长） */
const recentRecords = computed(() =>
  (pomo.stats?.records ?? []).filter((item) => item.phase === 'focus').slice(0, 6),
);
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
          <WbTag :tone="phaseTone" size="sm">{{ phaseLabel }}</WbTag>
          <span class="cycle">{{ cycleText }}</span>
        </div>

        <div class="ring-wrap">
          <svg
            class="ring"
            :width="RING_RADIUS * 2 + 22"
            :height="RING_RADIUS * 2 + 22"
            :viewBox="`0 0 ${RING_RADIUS * 2 + 22} ${RING_RADIUS * 2 + 22}`"
          >
            <g :transform="`translate(${RING_RADIUS + 11}, ${RING_RADIUS + 11})`">
              <circle class="ring-track" :r="RING_RADIUS" />
              <circle
                class="ring-progress"
                :r="RING_RADIUS"
                :stroke-dasharray="RING_CIRCUMFERENCE"
                :stroke-dashoffset="ringOffset"
              />
            </g>
          </svg>

          <div class="ring-center">
            <div class="time" :class="{ 'is-paused': pomo.paused }">{{ timeText }}</div>
            <div class="task" :title="pomo.taskLabel ?? '未关联任务'">
              {{ pomo.isFocus ? '正在专注' : '休息中' }}：{{ pomo.taskLabel ?? '自由专注' }}
            </div>
            <div class="dots" :aria-label="`本轮已完成 ${pomo.progress.focusInCycle} 个番茄`">
              <span v-for="(on, index) in dots" :key="index" :class="{ on }" />
            </div>
          </div>
        </div>

        <div class="actions">
          <WbButton variant="glass" size="sm" @click="onReset">
            <template #icon><WbIcon name="refresh" :size="15" /></template>
            重置
          </WbButton>
          <WbButton @click="onPrimary">
            <template #icon>
              <WbIcon :name="pomo.running && !pomo.paused ? 'timer' : 'check'" :size="15" />
            </template>
            {{ primaryText }}
          </WbButton>
          <WbButton variant="glass" size="sm" @click="onSkip">
            跳过
            <template #icon><WbIcon name="chevron-right" :size="15" /></template>
          </WbButton>
        </div>

        <!-- 关联任务 -->
        <div class="chips-block">
          <span class="chips-label">关联任务</span>
          <div class="chips">
            <button
              class="chip"
              :class="{ 'is-active': pomo.todoId === null }"
              type="button"
              @click="pickTask(null, null)"
            >
              自由专注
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
          <p v-if="todoChips.length === 0" class="hint">
            还没有未完成的待办。可以去「待办事项」建几条，或者直接自由专注。
          </p>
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
                    连续专注 {{ pomo.stats.streakDays }} 天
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
              <div class="stat-num">{{ formatCountdown(pomo.stats.focusSeconds) }}</div>
              <div class="stat-label">专注时长</div>
            </div>
            <div class="stat">
              <div class="stat-num">{{ pomo.stats.completionRate }}%</div>
              <div class="stat-label">完成率</div>
            </div>
          </div>

          <p class="hint hint--rule">中断的番茄不计入时长与番茄数，但会进完成率的分母</p>
        </WbCard>

        <WbCard>
          <template #header><div class="card-title">专注记录</div></template>

          <div v-if="recentRecords.length > 0" class="records">
            <div v-for="record in recentRecords" :key="record.id" class="record">
              <span class="record-ico">
                <WbIcon :name="record.completed ? 'check-circle' : 'x-circle'" :size="15" />
              </span>
              <div class="record-main">
                <div class="record-title">{{ record.taskLabel ?? '自由专注' }}</div>
                <div class="record-meta">
                  {{ formatCountdown(record.actualSeconds) }}
                  <template v-if="!record.completed"> · 中断</template>
                </div>
              </div>
              <span class="record-time">{{ formatRelativeTime(record.startedAt) }}</span>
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
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: @space-5;

  padding: @space-6 @space-5;
}

.phase {
  display: flex;
  align-items: center;
  gap: 10px;
}

.cycle {
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.ring-wrap {
  position: relative;
  width: 238px;
  height: 238px;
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
  stroke: var(--wb-color-primary);
  stroke-width: 11;
  stroke-linecap: round;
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
  font-size: 46px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: -1px;
  color: var(--wb-color-text-1);

  /* 暂停时明显变淡，避免「看起来还在走」的误判 */
  &.is-paused {
    opacity: 0.45;
  }
}

.task {
  max-width: 190px;
  font-size: 12px;
  color: var(--wb-color-text-3);

  .truncate();
}

.dots {
  display: flex;
  gap: 5px;
  margin-top: 2px;

  span {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--wb-color-text-3) 28%, transparent);
    transition: background @dur-base @ease-out;
  }

  span.on {
    background: var(--wb-color-primary);
  }
}

.actions {
  display: flex;
  align-items: center;
  gap: @space-2;
}

/* ---- 任务 chips ---- */
.chips-block {
  width: 100%;
  padding-top: @space-4;
  border-top: 1px solid var(--wb-glass-border-soft);
}

.chips-label {
  display: block;
  margin-bottom: 9px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: center;
}

.chip {
  max-width: 220px;
  height: 28px;
  padding: 0 12px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);

  .truncate();
  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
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
  gap: @space-2;
}

.stat {
  text-align: center;
}

.stat-num {
  font-size: 21px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--wb-color-text-1);
}

.stat-label {
  margin-top: 3px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.hint {
  margin-top: @space-3;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.hint--rule {
  padding-top: @space-3;
  border-top: 1px solid var(--wb-glass-border-soft);
}

/* ---- 记录 ---- */
.records {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.record {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 6px 4px;
}

.record-ico {
  display: grid;
  place-items: center;
  flex: none;
  color: var(--wb-color-text-3);
}

.record-main {
  flex: 1;
  min-width: 0;
}

.record-title {
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.record-meta {
  margin-top: 1px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.record-time {
  flex: none;
  font-size: 11px;
  color: var(--wb-color-text-3);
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
