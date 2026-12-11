<script setup lang="ts">
import { computed } from 'vue';
import WbIcon from '../icon/WbIcon.vue';
import WbPopover from '../popover/WbPopover.vue';

defineOptions({ name: 'WbTimePicker' });

/**
 * 时间选择器（自绘面板，不依赖浏览器原生 `<input type="time">`）。
 *
 * 值与日程契约一致：本地 `HH:mm` 字符串，空串表示「未指定」。
 * 面板按步长生成时间列表，避免原生控件在不同浏览器里长相与交互都不一致。
 */
interface Props {
  /** 值（`HH:mm`）；空串表示未指定 */
  modelValue?: string;
  /** 步长（分钟），默认 15 */
  step?: number;
  /** 未选择时的占位文案 */
  placeholder?: string;
  /** 禁用 */
  disabled?: boolean;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  step: 15,
  placeholder: '未指定',
  disabled: false,
  ariaLabel: '选择时间',
});

const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

/** 面板选项（00:00 ~ 23:45） */
const options = computed(() => {
  const step = Math.min(60, Math.max(1, Math.round(props.step)));
  const result: string[] = [];
  for (let minutes = 0; minutes < 24 * 60; minutes += step) {
    const hh = `${Math.floor(minutes / 60)}`.padStart(2, '0');
    const mm = `${minutes % 60}`.padStart(2, '0');
    result.push(`${hh}:${mm}`);
  }
  return result;
});

/** 选择时间 */
function pick(value: string, close: () => void): void {
  emit('update:modelValue', value);
  close();
}

/** 清除选择 */
function clear(close: () => void): void {
  emit('update:modelValue', '');
  close();
}
</script>

<template>
  <WbPopover placement="bottom-start" :width="190" :disabled="disabled">
    <template #trigger>
      <button
        class="wb-time-picker__trigger"
        type="button"
        :disabled="disabled"
        :aria-label="ariaLabel"
      >
        <WbIcon name="clock" :size="15" />
        <span class="wb-time-picker__value" :class="{ 'is-empty': !modelValue }">
          {{ modelValue || placeholder }}
        </span>
      </button>
    </template>

    <template #default="{ close }">
      <div class="wb-time-picker">
        <div class="wb-time-picker__head">
          <span>选择时间</span>
          <button
            v-if="modelValue"
            type="button"
            class="wb-time-picker__clear"
            @click="clear(close)"
          >
            清除
          </button>
        </div>
        <div class="wb-time-picker__list" role="listbox" :aria-label="ariaLabel">
          <button
            v-for="option in options"
            :key="option"
            class="wb-time-picker__option"
            :class="{ 'is-active': option === modelValue }"
            type="button"
            role="option"
            :aria-selected="option === modelValue"
            @click="pick(option, close)"
          >
            {{ option }}
          </button>
        </div>
      </div>
    </template>
  </WbPopover>
</template>

<style scoped lang="less">
.wb-time-picker__trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;

  width: 100%;
  min-height: 38px;
  padding: 0 12px;
  border: 1px solid var(--wb-glass-border-soft);
  border-radius: var(--wb-radius-md);
  background: var(--wb-glass-hi);

  color: var(--wb-color-text-1);
  font-size: 13px;
  cursor: pointer;

  .focus-ring();

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.wb-time-picker__value {
  flex: 1;
  text-align: left;
  font-variant-numeric: tabular-nums;

  &.is-empty {
    color: var(--wb-color-text-3);
  }
}

.wb-time-picker {
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

.wb-time-picker__head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  font-size: 12px;
  font-weight: 700;
  color: var(--wb-color-text-2);
}

.wb-time-picker__clear {
  border: 0;
  background: transparent;
  color: var(--wb-color-primary);
  font-size: 12px;
  cursor: pointer;
}

.wb-time-picker__list {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 4px;
  max-height: 260px;
  overflow-y: auto;

  .no-scrollbar();
}

.wb-time-picker__option {
  min-height: 30px;
  border: 1px solid transparent;
  border-radius: var(--wb-radius-sm);
  background: transparent;

  color: var(--wb-color-text-2);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
  }

  &.is-active {
    color: var(--wb-color-primary);
    border-color: color-mix(in srgb, var(--wb-color-primary) 40%, transparent);
    background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
  }
}
</style>
