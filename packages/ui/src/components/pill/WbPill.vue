<script setup lang="ts">
import { computed } from 'vue';
import type { Option } from '../../types';

defineOptions({ name: 'WbPill' });

interface Props {
  /** 当前选中值（单选） */
  modelValue?: string;
  /** 选项；`label` 里可以直接带计数文案（如「今天 3」） */
  options: readonly Option<string>[];
  /** 尺寸 */
  size?: 'sm' | 'md';
  /** 无障碍标签（这是一组筛选按钮，没有 label 时读屏只会念出「今天 3」） */
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  size: 'md',
  ariaLabel: '筛选',
});

const emit = defineEmits<{
  /** 选中项变化 */
  'update:modelValue': [value: string];
}>();

/** 选项是否可交互（全部禁用时整组不响应） */
const allDisabled = computed(() => props.options.every((option) => option.disabled));

/**
 * 选中某一项。
 *
 * 已选中项**不会**被取消：这是单选筛选器，「不选」由「全部」这一项表达。
 * 若允许点掉当前项，会出现「什么都没选但列表还在筛选」的状态。
 *
 * @param option 被点击的选项
 */
function select(option: Option<string>): void {
  if (option.disabled || option.value === props.modelValue) return;
  emit('update:modelValue', option.value);
}
</script>

<template>
  <div class="wb-pill-group" :class="`wb-pill-group--${size}`" role="group" :aria-label="ariaLabel">
    <button
      v-for="option in options"
      :key="option.value"
      class="wb-pill"
      :class="{ 'is-active': option.value === modelValue }"
      type="button"
      role="radio"
      :aria-checked="option.value === modelValue"
      :disabled="option.disabled || allDisabled"
      @click="select(option)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped lang="less">
.wb-pill-group {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.wb-pill {
  height: 30px;
  padding: 0 13px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  white-space: nowrap;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    color @dur-fast @ease-out,
    background @dur-base @ease-out,
    box-shadow @dur-base @ease-out,
    transform @dur-fast @ease-out;

  .focus-ring();

  &:hover:not(:disabled):not(.is-active) {
    color: var(--wb-color-text-1);
    transform: translateY(-1px);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.wb-pill.is-active {
  color: var(--wb-color-on-primary);
  font-weight: 600;
  background: var(--wb-gradient);
  border-color: transparent;
  box-shadow: 0 4px 14px var(--wb-glow);
}

.wb-pill-group--sm .wb-pill {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
}

/* 触控档：胶囊也要满足 44px 的最小点击高度 */
.only-bp(xs, {
  .wb-pill-group {
    flex-wrap: nowrap;
    overflow-x: auto;
    padding-bottom: 2px;
    -webkit-overflow-scrolling: touch;
  }

  .wb-pill {
    min-height: @touch-target-min;
    flex: none;
  }
});
</style>
