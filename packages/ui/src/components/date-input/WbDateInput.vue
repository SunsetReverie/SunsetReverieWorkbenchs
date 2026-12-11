<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'WbDateInput' });

/**
 * 日期输入。
 *
 * 刻意基于**原生 `<input type="date">`** 而不是自绘日历：
 * 原生控件自带键盘输入、日历弹层、移动端原生选择器、本地化格式，
 * 而且完全可访问。自绘日历要复刻这些行为，成本远高于它的视觉收益。
 * 需要「日历网格 + 区间选择」时再单独做一个 `WbDatePicker` 替换本组件。
 */
interface Props {
  /** 值（Unix 毫秒，本地时区解释）；null 表示未选择 */
  modelValue?: number | null;
  /** 是否包含时间（切换到 datetime-local） */
  includeTime?: boolean;
  /** 禁用 */
  disabled?: boolean;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
  /** 最小可选日期（Unix 毫秒） */
  min?: number | null;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: null,
  includeTime: false,
  disabled: false,
  ariaLabel: '选择日期',
  min: null,
});

const emit = defineEmits<{
  /** 值变化；清空时为 null */
  'update:modelValue': [value: number | null];
}>();

/**
 * 补零到两位。
 *
 * @param value 数字
 * @returns 两位字符串
 */
function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 时间戳 → 原生 input 的 value（本地时区）。
 *
 * ⚠️ 不能用 `new Date(ts).toISOString().slice(0, 10)`：
 * toISOString 输出的是 **UTC** 日期，在东八区会让「今天 00:30」
 * 显示成昨天，用户看到的日期与存储的日期差一天。
 *
 * @param timestamp 时间戳；null 返回空串
 * @returns `YYYY-MM-DD` 或 `YYYY-MM-DDTHH:mm`
 */
function format(timestamp: number | null): string {
  if (timestamp === null) return '';
  const date = new Date(timestamp);
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  if (!props.includeTime) return day;
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * 原生 input 的 value → 时间戳（本地时区）。
 *
 * 同样刻意避开 `new Date('2026-09-15')`：那种写法按 UTC 解析日期字符串，
 * 东八区会得到前一天 08:00，于是「选今天」存下去变成昨天。
 *
 * @param value input 的值
 * @returns 时间戳；空串返回 null
 */
function parse(value: string): number | null {
  if (!value) return null;

  const [datePart, timePart] = value.split('T');
  const [year, month, day] = (datePart ?? '').split('-').map(Number);
  if (!year || !month || !day) return null;

  if (!timePart) return new Date(year, month - 1, day).getTime();

  const [hour, minute] = timePart.split(':').map(Number);
  return new Date(year, month - 1, day, hour ?? 0, minute ?? 0).getTime();
}

/** 绑到 input 的值 */
const inputValue = computed(() => format(props.modelValue));

/** 可选下限 */
const minValue = computed(() => (props.min ? format(props.min) : undefined));

/**
 * 处理输入变化。
 *
 * @param event 原生 change 事件
 */
function onChange(event: Event): void {
  emit('update:modelValue', parse((event.target as HTMLInputElement).value));
}
</script>

<template>
  <label class="wb-date-input" :class="{ 'is-disabled': disabled }">
    <input
      class="wb-date-input__field"
      :type="includeTime ? 'datetime-local' : 'date'"
      :value="inputValue"
      :min="minValue"
      :disabled="disabled"
      :aria-label="ariaLabel"
      @change="onChange"
    />

    <!-- 有值时提供清空入口；日期一旦选上，靠键盘删字符很难清干净 -->
    <button
      v-if="modelValue !== null && !disabled"
      class="wb-date-input__clear"
      type="button"
      aria-label="清除日期"
      @click.prevent="emit('update:modelValue', null)"
    >
      ×
    </button>
  </label>
</template>

<style scoped lang="less">
.wb-date-input {
  position: relative;
  display: inline-flex;
  align-items: center;

  height: 38px;
  padding: 0 10px 0 12px;
  border-radius: @radius-md;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent);

  transition:
    border-color @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  &:focus-within {
    border-color: color-mix(in srgb, var(--wb-color-primary) 55%, transparent);
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 3px color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }
}

.wb-date-input.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.wb-date-input__field {
  min-width: 122px;
  border: none;
  outline: none;
  background: transparent;

  font-family: var(--wb-font-family);
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  /* 让原生日历图标跟随主题：它在暗色下默认是黑色，看不见 */
  color-scheme: light dark;

  &::-webkit-calendar-picker-indicator {
    cursor: pointer;
    opacity: 0.55;

    &:hover {
      opacity: 0.9;
    }
  }

  &:disabled {
    cursor: not-allowed;
  }
}

.wb-date-input__clear {
  display: grid;
  place-items: center;

  width: 20px;
  height: 20px;
  margin-left: 2px;
  border-radius: 50%;

  font-size: 15px;
  line-height: 1;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}
</style>
