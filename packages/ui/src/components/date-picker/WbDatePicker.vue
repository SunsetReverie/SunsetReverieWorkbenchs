<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import WbIcon from '../icon/WbIcon.vue';
import WbSwitch from '../switch/WbSwitch.vue';
import { useClickOutside } from '../../composables/useClickOutside';
import { useFloatingPosition, type Placement } from '../../composables/useFloatingPosition';

defineOptions({ name: 'WbDatePicker' });

/**
 * 日期选择器（自绘日历面板，可选具体时刻）。
 *
 * 与 `WbDateInput` 的分工：
 * - `WbDateInput` 走**原生** `<input type="date">`，白拿键盘输入、移动端原生
 *   选择器与本地化格式，代价是弹层长相由浏览器决定（与玻璃拟态格格不入），
 *   而且只能选到「日」；
 * - 本组件自绘面板，视觉取自设计稿的 `.cal`，外观完全受控，且能选到「时:分」。
 *
 * **值语义**（与全站口径一致，别在这里另立规则）：
 * - `includeTime = false`：值恒为该日**本地 00:00**；
 * - `includeTime = true`：勾了「指定时刻」才带上 HH:mm，否则仍是 00:00。
 *
 * 「00:00 = 只选了日期（当天全天有效）」这个约定不是本组件发明的：
 * `core` 的 `resolveDueState` 正是按它决定要不要显示时刻（纯日期只显示
 * 「今天」，带时刻才显示「今天 09:00」）。两边必须一致，否则会出现
 * 触发器写着「今天 09:00」而列表标签只写「今天」的错位。
 */
interface Props {
  /** 值（Unix 毫秒，本地时区解释）；null 表示未选择 */
  modelValue?: number | null;
  /** 是否提供「指定时刻」的输入（默认只选到日期） */
  includeTime?: boolean;
  /** 最小可选日期（Unix 毫秒；按本地日比较，当天本身可选） */
  min?: number | null;
  /** 最大可选日期（Unix 毫秒；按本地日比较） */
  max?: number | null;
  /** 禁用 */
  disabled?: boolean;
  /** 未选择时的占位文案 */
  placeholder?: string;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  includeTime: false,
  min: null,
  max: null,
  disabled: false,
  ariaLabel: '选择日期',
});

const emit = defineEmits<{
  /** 值变化；清空时为 null */
  'update:modelValue': [value: number | null];
}>();

/* ==================== 常量与纯函数 ==================== */

/** 一天的毫秒数。仅用于「日差」换算，生成日期一律走 Date 构造器（见下） */
const DAY_MS = 86_400_000;

/** 星期表头（周一起始，与设计稿 .cal-week 一致） */
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'] as const;

/**
 * 取某时间戳所在**本地日**的零点。
 *
 * @param timestamp Unix 毫秒
 * @returns 该日本地 00:00 的时间戳
 */
function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * 由「年、月、日」构造时间戳（本地时区）。
 *
 * ⚠️ 不要用 `base + n * DAY_MS` 做日期加减：夏令时切换的那一天只有 23 或 25 小时，
 * 加减会漂到前/后一天的 23:00，典型症状是「选中的日期差一天」。
 * `Date.setDate()` 会按日历处理，这也是下面 `addDays` 走它的原因。
 *
 * @param year 年
 * @param month 月（0-11）
 * @param day 日
 * @returns Unix 毫秒
 */
function fromParts(year: number, month: number, day: number): number {
  return new Date(year, month, day).getTime();
}

/**
 * 日期加减。
 *
 * @param timestamp 基准日的时间戳
 * @param days 天数（可负）
 * @returns 结果时间戳
 */
function addDays(timestamp: number, days: number): number {
  const date = new Date(timestamp);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

/**
 * 补零到两位。
 *
 * @param value 数字
 * @returns 两位字符串
 */
function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 周一为 0 的星期序号。
 *
 * @param timestamp Unix 毫秒
 * @returns 0（周一）到 6（周日）
 */
function weekdayIndex(timestamp: number): number {
  return (new Date(timestamp).getDay() + 6) % 7;
}

/* ==================== 状态 ==================== */

/** 折叠状态 */
const open = ref(false);

/** 触发器包裹层（定位与「点击外部」都以它为锚点） */
const wrapperRef = ref<HTMLElement | null>(null);
/** 触发按钮（关闭后焦点归还给它） */
const triggerRef = ref<HTMLButtonElement | null>(null);
/** 面板 */
const panelRef = ref<HTMLElement | null>(null);

/** 面板当前展示的年 / 月（月为 0-11） */
const viewYear = ref(0);
const viewMonth = ref(0);

/** 键盘焦点所在的那一天（本地日零点时间戳）——roving tabindex 的「落点」 */
const focusDay = ref(0);

/** 是否带上具体时刻 */
const withTime = ref(false);
/** 时刻草稿（未选日期时先记在这里，点日期时一起提交） */
const draftHour = ref(9);
const draftMinute = ref(0);

const placement = ref<Placement>('bottom-start');

const floatingStyle = useFloatingPosition(wrapperRef, panelRef, {
  placement,
  active: open,
  offset: 8,
});

// 点击外部关闭。**不接管 Esc**：本组件的 Esc 关闭要把焦点还给触发器，
// 而 useClickOutside 的 Esc 分支无法区分「键盘关闭」与「鼠标点走」，
// 统一归还焦点会让鼠标用户点空白处时焦点被抢回、页面发生跳动。
useClickOutside([wrapperRef, panelRef], {
  enabled: open,
  escape: false,
  onClose: () => {
    open.value = false;
  },
});

/* ==================== 展示 ==================== */

/** 占位文案：调用方没给时按是否含时刻给一个默认值 */
const placeholderText = computed(
  () => props.placeholder ?? (props.includeTime ? '设置截止时间' : '选择日期'),
);

/**
 * 触发器文案。
 *
 * 相对说法（今天 / 明天 / 昨天）与 `core` 的 `resolveDueState` 同口径：
 * 近处用相对说法更直观，超过一周退回具体日期。
 */
const displayText = computed(() => {
  const value = props.modelValue;
  if (value === null) return placeholderText.value;

  const date = new Date(value);
  const diffDays = Math.round((startOfDay(value) - startOfDay(Date.now())) / DAY_MS);

  let label: string;
  if (diffDays === 0) label = '今天';
  else if (diffDays === 1) label = '明天';
  else if (diffDays === -1) label = '昨天';
  else if (date.getFullYear() === new Date().getFullYear()) {
    label = `${date.getMonth() + 1}月${date.getDate()}日`;
  } else {
    label = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  }

  // 00:00 视为「只选了日期」，不显示时刻 —— 与列表标签的判断一致
  const hasTime = date.getHours() !== 0 || date.getMinutes() !== 0;
  if (props.includeTime && hasTime)
    return `${label} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  return label;
});

/** 面板标题 */
const monthTitle = computed(() => `${viewYear.value}年${viewMonth.value + 1}月`);

/** 日历格 */
interface DayCell {
  /** 该日本地零点 */
  ts: number;
  /** 日 */
  day: number;
  /** 是否属于当前展示的月份（否则是上/下月的补位） */
  inMonth: boolean;
  /** 是否今天 */
  isToday: boolean;
  /** 是否选中 */
  isSelected: boolean;
  /** 是否键盘焦点所在 */
  isFocus: boolean;
  /** 是否不可选（早于 min 或晚于 max） */
  isDisabled: boolean;
}

/**
 * 当月日历格。
 *
 * 格数按「周一开头 + 补齐整周」算，因此是 28 / 35 / 42 个的自适应值，
 * 不用固定 6 行 —— 固定 6 行会让大多数月份底下多出一整行空位。
 */
const cells = computed<DayCell[]>(() => {
  const first = fromParts(viewYear.value, viewMonth.value, 1);
  const offset = weekdayIndex(first);
  const daysInMonth = new Date(viewYear.value, viewMonth.value + 1, 0).getDate();
  const total = Math.ceil((offset + daysInMonth) / 7) * 7;

  const todayStart = startOfDay(Date.now());
  const selectedStart = props.modelValue === null ? null : startOfDay(props.modelValue);
  const minStart = props.min === null ? null : startOfDay(props.min);
  const maxStart = props.max === null ? null : startOfDay(props.max);

  const list: DayCell[] = [];
  for (let index = 0; index < total; index += 1) {
    const ts = addDays(first, index - offset);
    list.push({
      ts,
      day: new Date(ts).getDate(),
      inMonth: index >= offset && index < offset + daysInMonth,
      isToday: ts === todayStart,
      isSelected: ts === selectedStart,
      isFocus: ts === focusDay.value,
      isDisabled: (minStart !== null && ts < minStart) || (maxStart !== null && ts > maxStart),
    });
  }
  return list;
});

/** 日期按钮的无障碍名称：日期本身读屏软件念不出来 */
function dayLabel(cell: DayCell): string {
  const date = new Date(cell.ts);
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 周${WEEK_LABELS[weekdayIndex(cell.ts)]}`;
}

/* ==================== 交互 ==================== */

/** 打开 / 关闭 */
function togglePanel(): void {
  if (open.value) closePanel();
  else openPanel();
}

/** 打开面板：把草稿同步成当前值，并把焦点放进面板 */
function openPanel(): void {
  if (props.disabled) return;
  syncDraft();
  open.value = true;
  void focusDayButton();
}

/**
 * 关闭面板。
 *
 * 只有「焦点本来就在面板里」时才把焦点还给触发器：鼠标点空白处关闭时
 * 抢焦点会让页面滚动位置跳一下，用户并没有在用键盘。
 */
function closePanel(): void {
  if (!open.value) return;
  const active = document.activeElement;
  const restore = active instanceof HTMLElement && panelRef.value?.contains(active) === true;

  open.value = false;
  if (!restore) return;

  // 不还给触发器的话，焦点元素随面板一起从 DOM 消失，
  // 浏览器把焦点丢给 body —— 键盘用户按 Tab 会从页面开头重新找起
  void nextTick(() => triggerRef.value?.focus());
}

/** 用当前值填充草稿（面板打开时调用） */
function syncDraft(): void {
  const value = props.modelValue;
  const base = value ?? Date.now();
  const date = new Date(base);

  viewYear.value = date.getFullYear();
  viewMonth.value = date.getMonth();
  focusDay.value = startOfDay(base);

  const hasTime = date.getHours() !== 0 || date.getMinutes() !== 0;
  withTime.value = value !== null && hasTime;
  draftHour.value = value !== null && hasTime ? date.getHours() : 9;
  draftMinute.value = value !== null && hasTime ? date.getMinutes() : 0;
}

/**
 * 把 DOM 焦点移到「焦点日」上。
 *
 * 焦点日恰好不可选（早于 min）时退回面板本身：面板是可聚焦的，
 * 键盘仍能用方向键继续走，而不是掉到 body 上什么都按不动。
 */
async function focusDayButton(): Promise<void> {
  await nextTick();
  const el = panelRef.value?.querySelector<HTMLElement>(`[data-day="${focusDay.value}"]`);
  if (el !== null && el !== undefined && !el.hasAttribute('disabled')) {
    el.focus();
    return;
  }
  panelRef.value?.focus();
}

/**
 * 把「某日 + 草稿时刻」组装成值。
 *
 * @param dayStart 该日本地零点
 * @returns Unix 毫秒
 */
function composeValue(dayStart: number): number {
  if (!props.includeTime || !withTime.value) return dayStart;
  return new Date(dayStart).setHours(draftHour.value, draftMinute.value, 0, 0);
}

/** 提交当前值（用于改时刻、切「指定时刻」这类原地修改） */
function applyDraft(): void {
  if (props.modelValue === null) return; // 还没选日期：只更新草稿，等点日期时一起提交
  emit('update:modelValue', composeValue(startOfDay(props.modelValue)));
}

/**
 * 选中某一天。
 *
 * @param cell 日历格
 */
function pickDay(cell: DayCell): void {
  if (cell.isDisabled) return;
  emit('update:modelValue', composeValue(cell.ts));

  // 纯日期时点击即完成，直接收起；带时刻时留在面板里 ——
  // 用户多半还要接着调「几点」，收起来就得再点一次
  if (!props.includeTime) closePanel();
}

/**
 * 触发器上的键盘操作：Esc 关面板。
 *
 * 同样要 `stopPropagation` —— 理由见 `onPanelKeydown`：
 * WbModal 在 window 上监听 Esc，冒泡上去会把外层弹窗一起关掉。
 *
 * @param event 键盘事件
 */
function onTriggerKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  closePanel();
}

/** 清除（触发器上的 × ） */
function clear(): void {
  emit('update:modelValue', null);
  closePanel();
}

/**
 * 快捷项：以今天为基准偏移若干天。
 *
 * @param days 偏移天数（0 = 今天）
 */
function pickShortcut(days: number): void {
  const target = addDays(startOfDay(Date.now()), days);
  emit('update:modelValue', composeValue(target));
  if (!props.includeTime) closePanel();
}

/** 「下周一」：从今天起找到下一个周一（今天若是周一则取下周） */
function pickNextMonday(): void {
  const today = startOfDay(Date.now());
  const delta = 7 - weekdayIndex(today);
  emit('update:modelValue', composeValue(addDays(today, delta)));
  if (!props.includeTime) closePanel();
}

/**
 * 切换月份。
 *
 * @param delta -1 上个月 / 1 下个月
 */
function shiftMonth(delta: number): void {
  const base = new Date(viewYear.value, viewMonth.value + delta, 1);
  viewYear.value = base.getFullYear();
  viewMonth.value = base.getMonth();

  // 键盘焦点跟到新月份的同一天（该月没有 31 号就退到月末）。
  // 不跟的话方向键会在「视图外的某一天」上移动，面板看起来毫无反应
  const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const day = Math.min(new Date(focusDay.value).getDate(), daysInMonth);
  focusDay.value = fromParts(base.getFullYear(), base.getMonth(), day);
  void focusDayButton();
}

/**
 * 移动键盘焦点。
 *
 * @param delta 天数偏移（±1 为左右，±7 为上下）
 */
function moveFocus(delta: number): void {
  const next = addDays(focusDay.value, delta);
  const date = new Date(next);
  viewYear.value = date.getFullYear();
  viewMonth.value = date.getMonth();
  focusDay.value = next;
  void focusDayButton();
}

/**
 * 面板内的键盘操作。
 *
 * `Enter` / `Space` 不在这里处理：焦点落在某个日期按钮上时，
 * 浏览器原生就会把它转成 click，自行处理反而会触发两次。
 *
 * @param event 键盘事件
 */
function onPanelKeydown(event: KeyboardEvent): void {
  const key = event.key;

  if (key === 'Escape') {
    event.preventDefault();
    // ⚠️ 必须阻止冒泡：WbModal 在 window 上监听 Esc 关闭自己。
    // 事件冒泡上去的后果是「关掉日期面板」顺带把整个编辑弹窗也关了 ——
    // 用户在弹窗里改了半天的内容会一起消失，而且看起来像是组件抽风。
    event.stopPropagation();
    closePanel();
    return;
  }

  if (key === 'PageUp') {
    event.preventDefault();
    shiftMonth(-1);
    return;
  }
  if (key === 'PageDown') {
    event.preventDefault();
    shiftMonth(1);
    return;
  }

  // Home / End：跳到本周的第一天 / 最后一天
  const weekStart = weekdayIndex(focusDay.value);

  let delta: number;
  if (key === 'ArrowLeft') delta = -1;
  else if (key === 'ArrowRight') delta = 1;
  else if (key === 'ArrowUp') delta = -7;
  else if (key === 'ArrowDown') delta = 7;
  else if (key === 'Home') delta = -weekStart;
  else if (key === 'End') delta = 6 - weekStart;
  else return;

  event.preventDefault();
  moveFocus(delta);
}

/**
 * 提交时刻输入。
 *
 * 输入框是非受控的（只在 change 时回写），因为「受控 + 输入即校验」
 * 会让用户输到一半就被改写 —— 想输 18 时打到 1 就被夹成 01，非常难用。
 *
 * @param event 原生事件
 * @param field 字段：hour（0-23）/ minute（0-59）
 */
function commitTimeInput(event: Event, field: 'hour' | 'minute'): void {
  const input = event.target as HTMLInputElement;
  const max = field === 'hour' ? 23 : 59;
  const current = field === 'hour' ? draftHour.value : draftMinute.value;
  const parsed = Number.parseInt(input.value.trim(), 10);
  const next = Number.isNaN(parsed) ? current : Math.min(Math.max(parsed, 0), max);

  if (field === 'hour') draftHour.value = next;
  else draftMinute.value = next;

  applyDraft();
  // 把规范化后的值写回输入框：输了「7」或「99」都要让用户看到被修正的结果
  input.value = pad2(next);
}

/**
 * 切换「指定时刻」。
 *
 * @param value 开关的新状态（用开关抛出的值，而不是自己取反：
 * 自己取反在「事件与内部状态不同步」时会反转错方向）
 */
function onToggleTime(value: boolean): void {
  withTime.value = value;
  applyDraft();
}
</script>

<template>
  <span ref="wrapperRef" class="wb-dp" :class="{ 'is-open': open, 'is-disabled': disabled }">
    <button
      ref="triggerRef"
      class="wb-dp__trigger"
      type="button"
      :disabled="disabled"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-label="ariaLabel"
      @click="togglePanel"
      @keydown="onTriggerKeydown"
    >
      <WbIcon class="wb-dp__icon" name="calendar" :size="15" />
      <span class="wb-dp__text" :class="{ 'is-empty': modelValue === null }">
        {{ displayText }}
      </span>
    </button>

    <!-- 有值时提供清空入口；日期一旦选上，靠键盘删字符很难清干净 -->
    <button
      v-if="modelValue !== null && !disabled"
      class="wb-dp__clear"
      type="button"
      aria-label="清除日期"
      @click="clear"
    >
      <WbIcon name="close" :size="12" />
    </button>
  </span>

  <Teleport to="body">
    <div
      v-if="open"
      ref="panelRef"
      class="wb-dp__panel wb-glass"
      :style="floatingStyle"
      role="dialog"
      :aria-label="ariaLabel"
      tabindex="-1"
      @keydown="onPanelKeydown"
    >
      <div class="wb-dp__head">
        <span class="wb-dp__title">{{ monthTitle }}</span>
        <span class="wb-dp__nav">
          <button class="wb-dp__nav-btn" type="button" aria-label="上个月" @click="shiftMonth(-1)">
            <WbIcon name="chevron-left" :size="15" />
          </button>
          <button class="wb-dp__nav-btn" type="button" aria-label="下个月" @click="shiftMonth(1)">
            <WbIcon name="chevron-right" :size="15" />
          </button>
        </span>
      </div>

      <div class="wb-dp__shortcuts">
        <button class="wb-dp__shortcut" type="button" @click="pickShortcut(0)">今天</button>
        <button class="wb-dp__shortcut" type="button" @click="pickShortcut(1)">明天</button>
        <button class="wb-dp__shortcut" type="button" @click="pickNextMonday">下周一</button>
      </div>

      <div class="wb-dp__week" aria-hidden="true">
        <span v-for="label in WEEK_LABELS" :key="label">{{ label }}</span>
      </div>

      <div class="wb-dp__grid">
        <button
          v-for="cell in cells"
          :key="cell.ts"
          class="wb-dp__day"
          :class="{
            'is-out': !cell.inMonth,
            'is-today': cell.isToday,
            'is-selected': cell.isSelected,
          }"
          type="button"
          :data-day="cell.ts"
          :tabindex="cell.isFocus ? 0 : -1"
          :disabled="cell.isDisabled"
          :aria-label="dayLabel(cell)"
          :aria-current="cell.isToday ? 'date' : undefined"
          :aria-pressed="cell.isSelected"
          @click="pickDay(cell)"
        >
          {{ cell.day }}
        </button>
      </div>

      <div v-if="includeTime" class="wb-dp__time">
        <span class="wb-dp__time-label">指定时刻</span>
        <WbSwitch
          :model-value="withTime"
          size="sm"
          label="指定具体时刻"
          @update:model-value="onToggleTime"
        />
        <span class="wb-dp__time-fields">
          <input
            class="wb-dp__time-input"
            type="text"
            inputmode="numeric"
            maxlength="2"
            :value="pad2(draftHour)"
            :disabled="!withTime"
            aria-label="小时"
            @change="commitTimeInput($event, 'hour')"
          />
          <span class="wb-dp__time-sep">:</span>
          <input
            class="wb-dp__time-input"
            type="text"
            inputmode="numeric"
            maxlength="2"
            :value="pad2(draftMinute)"
            :disabled="!withTime"
            aria-label="分钟"
            @change="commitTimeInput($event, 'minute')"
          />
        </span>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="less">
/* ---- 触发器 ---- */
.wb-dp {
  position: relative;
  display: inline-flex;
  align-items: center;

  min-width: 132px;
  height: 38px;
  padding: 0 8px 0 11px;
  border-radius: 13px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent);

  transition:
    border-color @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  /* 聚焦环放在包裹层：真正的焦点在里面的触发按钮上，靠 focus-within 透出来 */
  &:focus-within,
  &.is-open {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 3px color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }
}

.wb-dp.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.wb-dp__trigger {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0;
  border: 0;

  font-family: inherit;
  font-size: 12.5px;
  color: var(--wb-color-text-1);
  text-align: left;
  background: none;
  cursor: pointer;

  &:disabled {
    cursor: not-allowed;
  }

  &:focus {
    outline: none; /* 环画在包裹层上，见 .wb-dp:focus-within */
  }
}

.wb-dp__icon {
  flex: none;
  color: var(--wb-color-text-3);
}

.wb-dp__text {
  .truncate();

  &.is-empty {
    color: var(--wb-color-text-3);
  }
}

.wb-dp__clear {
  display: grid;
  place-items: center;
  flex: none;

  width: 18px;
  height: 18px;
  margin-left: 4px;
  border-radius: 50%;

  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* ---- 面板 ---- */
.wb-dp__panel {
  z-index: @z-dropdown;

  width: 300px;
  max-width: calc(100vw - 24px);
  padding: 12px;

  /* .glass(strong) 自带的 22px 圆角对小面板偏大，收紧一档 */
  border-radius: var(--wb-radius-md);
  .glass(strong);

  animation: wb-dp-in @dur-fast @ease-out both;

  &:focus {
    outline: none; /* 面板本身只在「焦点日不可选」时兜底聚焦，不画环 */
  }
}

.wb-dp__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding: 0 2px;
}

.wb-dp__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.wb-dp__nav {
  display: flex;
  gap: 4px;
}

.wb-dp__nav-btn {
  display: grid;
  place-items: center;

  width: 26px;
  height: 26px;
  border-radius: 8px;

  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
    background: color-mix(in srgb, var(--wb-color-surface-solid) 45%, transparent);
  }
}

.wb-dp__shortcuts {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}

.wb-dp__shortcut {
  padding: 4px 10px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-family: inherit;
  font-size: 11.5px;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-surface-solid) 30%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
    border-color: color-mix(in srgb, var(--wb-color-primary) 40%, transparent);
  }
}

.wb-dp__week,
.wb-dp__grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 2px;
}

.wb-dp__week span {
  padding: 4px 0 2px;

  font-size: 10.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);
  text-align: center;
}

.wb-dp__day {
  position: relative;
  display: grid;
  place-items: center;

  height: 32px;
  border-radius: 10px;

  font-family: inherit;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--wb-color-text-2);

  transition: background @dur-fast @ease-out;

  .focus-ring();

  /* 选中日期排除在外：hover 的半透明灰底会冲掉渐变底，白字就没法看了 */
  &:hover:not(:disabled):not(.is-selected) {
    background: color-mix(in srgb, var(--wb-color-surface-solid) 45%, transparent);
  }

  /* 上/下月的补位日：压暗但仍可点（点了就跳到那个月并选中） */
  &.is-out {
    opacity: 0.42;
  }

  /* 今天用描边圈而不是实底：实底要留给「选中」，两者叠加时也不会打架 */
  &.is-today {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
  }

  &.is-selected {
    color: var(--wb-color-on-primary);
    font-weight: 700;
    background: var(--wb-gradient);
    box-shadow: 0 4px 10px var(--wb-glow);
  }

  &:disabled {
    opacity: 0.28;
    cursor: not-allowed;
  }
}

/* 触控档：日期格是「手指点不准」的重灾区，放大到 44px 下限 */
.only-bp(xs, {
  .wb-dp__day {
    height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-dp__day {
    height: @touch-target-min;
  }
});

.wb-dp__time {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--wb-glass-border-soft);
}

.wb-dp__time-label {
  font-size: 12px;
  color: var(--wb-color-text-2);
}

.wb-dp__time-fields {
  display: flex;
  align-items: center;
  gap: 3px;
}

.wb-dp__time-input {
  width: 36px;
  height: 28px;
  text-align: center;
  border-radius: 9px;
  border: 1px solid var(--wb-glass-border-soft);

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));

  /*
   * 焦点指示用「描边变主色 + 柔和光晕」，与 WbInput 一致，不用硬 outline：
   * 文本类控件即使鼠标点击也匹配 :focus-visible（规范如此），硬描边
   * 会显得像校验失败。这里的样式需要自己写，因为 reset.less 的
   * `input:focus-visible { outline: none }` 已把原生轮廓抹掉了
   * （见 docs/落地陷阱与验收清单.md §8.5）。
   */
  &:focus-visible {
    outline: none;
    border-color: color-mix(in srgb, var(--wb-color-primary) 62%, transparent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.wb-dp__time-sep {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

@keyframes wb-dp-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
