<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import WbButton from '../button/WbButton.vue';
import WbIconButton from '../button/WbIconButton.vue';

defineOptions({ name: 'WbCalendar' });

/** 日历标记；color 可直接传 CSS 变量字符串，如 `var(--wb-tone-blue)` */
interface CalendarEvent {
  date: string;
  label?: string;
  color?: string;
}

interface Props {
  /** 选中的本地日期键 `YYYY-MM-DD` */
  modelValue?: string | null;
  /** 每日标记（同一天可多个） */
  events?: CalendarEvent[];
  /** 日期高亮形状：round 为默认填满格子的圆角色块，square 为独立正方形色块 */
  selectionShape?: 'round' | 'square';
  /** 是否给今天加背景 */
  highlightToday?: boolean;
  /** 是否把有日程标记日期的数字显示为强调色 */
  highlightEventDays?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  events: () => [],
  selectionShape: 'round',
  highlightToday: false,
  highlightEventDays: false,
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'day-click': [dateKey: string];
  /** 面板展示月份变化，参数为本地 `YYYY-MM`（外部翻月时也要同步月历标记） */
  'month-change': [monthKey: string];
}>();

const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

/** 补零 */
function pad(value: number): string {
  return `${value}`.padStart(2, '0');
}

/** Date → 本地日期键；刻意不用 toISOString（UTC 会让东八区凌晨差一天） */
function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 本地日期键 → 本地零点 Date */
function parseKey(value: string): Date {
  const [year = 1970, month = 1, day = 1] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** 取某天所在月的 1 号 */
function monthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** 当前面板展示的月份 */
const cursor = ref(monthStart(props.modelValue ? parseKey(props.modelValue) : new Date()));

watch(
  () => props.modelValue,
  (value) => {
    if (!value) return;
    const next = monthStart(parseKey(value));
    if (next.getTime() !== cursor.value.getTime()) {
      cursor.value = next;
      emitMonthChange();
    }
  },
);

/** 月份标题 */
const monthTitle = computed(
  () => `${cursor.value.getFullYear()}年 ${cursor.value.getMonth() + 1}月`,
);

/** 通知外部当前展示月份，便于同步刷新按月的业务标记 */
function emitMonthChange(): void {
  emit('month-change', `${cursor.value.getFullYear()}-${pad(cursor.value.getMonth() + 1)}`);
}

/** 标记按日期分组 */
const eventsByDate = computed(() => {
  const map = new Map<string, CalendarEvent[]>();
  for (const event of props.events) {
    const list = map.get(event.date) ?? [];
    list.push(event);
    map.set(event.date, list);
  }
  return map;
});

/** 6 行 × 7 列日历格（周一起始） */
const cells = computed(() => {
  const year = cursor.value.getFullYear();
  const month = cursor.value.getMonth();
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - offset);
  const todayKey = dateKey(new Date());

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = dateKey(date);
    return {
      date,
      key,
      day: date.getDate(),
      inMonth: date.getMonth() === month,
      isToday: key === todayKey,
      selected: key === props.modelValue,
      events: eventsByDate.value.get(key) ?? [],
    };
  });
});

/** 切换月份 */
function shiftMonth(delta: number): void {
  cursor.value = new Date(cursor.value.getFullYear(), cursor.value.getMonth() + delta, 1);
  emitMonthChange();
}

/** 回到今天并选中 */
function goToday(): void {
  const today = new Date();
  cursor.value = monthStart(today);
  emitMonthChange();
  emit('update:modelValue', dateKey(today));
}

/** 选中某一天 */
function select(key: string): void {
  emit('update:modelValue', key);
  emit('day-click', key);
}
</script>

<template>
  <div
    class="wb-calendar"
    :class="[
      `wb-calendar--${selectionShape}-selection`,
      {
        'wb-calendar--highlight-today': highlightToday,
        'wb-calendar--highlight-events': highlightEventDays,
      },
    ]"
  >
    <div class="wb-calendar__head">
      <WbIconButton
        icon="chevron-left"
        label="上个月"
        tooltip="上个月"
        size="sm"
        @click="shiftMonth(-1)"
      />
      <div class="wb-calendar__title">{{ monthTitle }}</div>
      <WbIconButton
        icon="chevron-right"
        label="下个月"
        tooltip="下个月"
        size="sm"
        @click="shiftMonth(1)"
      />
      <WbButton size="sm" variant="ghost" @click="goToday">今天</WbButton>
    </div>

    <div class="wb-calendar__week" aria-hidden="true">
      <span v-for="label in WEEK_LABELS" :key="label">{{ label }}</span>
    </div>

    <div class="wb-calendar__grid" role="grid" aria-label="月历">
      <button
        v-for="cell in cells"
        :key="cell.key"
        class="wb-calendar__cell"
        :class="{
          'is-out': !cell.inMonth,
          'is-today': cell.isToday,
          'is-selected': cell.selected,
          'has-events': cell.events.length > 0,
        }"
        type="button"
        :aria-label="`${cell.key}${cell.events.length ? `，${cell.events.length} 条日程` : ''}`"
        :aria-pressed="cell.selected"
        @click="select(cell.key)"
      >
        <span class="wb-calendar__day">{{ cell.day }}</span>
        <span class="wb-calendar__marks">
          <span
            v-for="(event, index) in cell.events.slice(0, cell.events.length > 3 ? 2 : 3)"
            :key="`${event.date}-${index}`"
            class="wb-calendar__mark"
            :style="{ background: event.color ?? 'var(--wb-color-primary)' }"
            aria-hidden="true"
          />
          <slot
            name="day-extra"
            :date-key="cell.key"
            :events="cell.events"
            :hidden-count="Math.max(0, cell.events.length - (cell.events.length > 3 ? 2 : 3))"
          />
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped lang="less">
.wb-calendar {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.wb-calendar__head {
  display: flex;
  align-items: center;
  gap: @space-2;
}

.wb-calendar__title {
  flex: 1;
  text-align: center;
  font-size: 14px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.wb-calendar__week,
.wb-calendar__grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
}

.wb-calendar__week {
  span {
    text-align: center;
    font-size: 11px;
    color: var(--wb-color-text-3);
  }
}

.wb-calendar__cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;

  min-height: 56px;
  padding: 6px 2px;
  border: 1px solid transparent;
  border-radius: var(--wb-radius-sm);
  background: transparent;

  color: var(--wb-color-text-2);
  font-size: 12px;
  cursor: pointer;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  }

  &.is-out {
    opacity: 0.35;
  }

  &.is-today {
    color: var(--wb-color-primary);
    font-weight: 800;
  }

  &.is-selected {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
    background: color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }
}

/* 日程页：今天加浅色背景，有日程的日期数字用主题色 */
.wb-calendar--highlight-today .wb-calendar__cell.is-today:not(.is-selected) {
  border-radius: 4px;
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
}

.wb-calendar--highlight-events .wb-calendar__cell.has-events .wb-calendar__day {
  color: var(--wb-color-primary);
  font-weight: 700;
}

/* 方形高亮：当前日期/悬停/选中的底色改成带小圆角的正方形，格子本身的圆角与配色不变 */
.wb-calendar--square-selection .wb-calendar__cell {
  position: relative;
  border-color: transparent;
  background: transparent;

  &::before {
    content: '';
    position: absolute;
    left: 50%;
    top: 50%;
    width: min(100%, 68px);
    aspect-ratio: 1;
    transform: translate(-50%, -50%);
    border: 1px solid transparent;
    border-radius: 8px;
    pointer-events: none;
  }

  &:hover::before {
    background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  }

  &.is-selected::before {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
    background: color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }

  > * {
    position: relative;
    z-index: 1;
  }
}

/* 方形高亮 + 今天强调：今天也用同款带边框的方形色块，不再铺满整格 */
.wb-calendar--square-selection.wb-calendar--highlight-today
  .wb-calendar__cell.is-today:not(.is-selected) {
  background: transparent;
}

.wb-calendar--square-selection.wb-calendar--highlight-today
  .wb-calendar__cell.is-today:not(.is-selected)::before {
  border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
}

.wb-calendar__marks {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: nowrap;
  gap: 3px;

  width: 100%;
  min-width: 0;
  min-height: 6px;
  overflow: hidden;
}

.wb-calendar__mark {
  flex: none;
  width: 5px;
  height: 5px;
  border-radius: 50%;
}
</style>
