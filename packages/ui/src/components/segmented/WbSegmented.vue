<script setup lang="ts">
import { computed } from 'vue';
import type { Option, Size } from '../../types';

defineOptions({ name: 'WbSegmented' });

interface Props {
  /** 双向绑定的选中值 */
  modelValue: string;
  /** 选项列表 */
  options: readonly Option[];
  /** 尺寸 */
  size?: Size;
  /** 无障碍标签（分段控件通常没有可见 label） */
  ariaLabel?: string;
  /**
   * 小屏是否自动降级为下拉。
   *
   * 默认开启：设置页的「主题模式」三段、「玻璃浓度」四段在 360px 下放不下，
   * 与其让每个页面各自判断，不如把能力放进组件。
   * 见 docs/响应式适配方案.md §6。
   */
  collapseOnXs?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  collapseOnXs: true,
});

const emit = defineEmits<{
  /** 选中值变化 */
  'update:modelValue': [value: string];
  /** 选中值变化（附带事件） */
  change: [value: string];
}>();

/** 窄屏且开启降级时，渲染为原生 select */
const useNativeSelect = computed(() => props.collapseOnXs);

/**
 * 选择某一项。
 * @param value 选项值
 * @param disabled 该项是否禁用
 */
function select(value: string, disabled?: boolean): void {
  if (disabled || value === props.modelValue) return;
  emit('update:modelValue', value);
  emit('change', value);
}

/**
 * 原生 select 的变化处理（窄屏降级路径）。
 * @param event 原生 change 事件
 */
function handleNativeChange(event: Event): void {
  emit('update:modelValue', (event.target as HTMLSelectElement).value);
  emit('change', (event.target as HTMLSelectElement).value);
}
</script>

<template>
  <div class="wb-segmented-host">
    <!-- 常规形态：分段控件 -->
    <div
      class="wb-segmented"
      :class="[`wb-segmented--${size}`, { 'wb-segmented--native-hidden': useNativeSelect }]"
      role="radiogroup"
      :aria-label="ariaLabel"
    >
      <button
        v-for="opt in options"
        :key="opt.value"
        class="wb-segmented__item"
        :class="{ 'is-active': opt.value === modelValue }"
        type="button"
        role="radio"
        :aria-checked="opt.value === modelValue"
        :disabled="opt.disabled"
        @click="select(opt.value, opt.disabled)"
      >
        {{ opt.label }}
      </button>
    </div>

    <!-- 窄屏降级：原生下拉（在 XS 档显示，见样式） -->
    <select
      v-if="useNativeSelect"
      class="wb-segmented__select"
      :value="modelValue"
      :aria-label="ariaLabel"
      @change="handleNativeChange"
    >
      <option v-for="opt in options" :key="opt.value" :value="opt.value" :disabled="opt.disabled">
        {{ opt.label }}
      </option>
    </select>
  </div>
</template>

<style scoped lang="less">
.wb-segmented-host {
  display: block;
}

/* 尺寸取自设计稿 .seg */
.wb-segmented {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: 13px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  /* 小屏允许换行，避免分段控件溢出容器 */
  flex-wrap: wrap;
  max-width: 100%;
}

.wb-segmented__item {
  height: 30px;
  padding: 0 14px;
  border-radius: 10px;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  white-space: nowrap;

  transition:
    color @dur-fast @ease-out,
    background @dur-base @ease-out;

  .focus-ring();

  /* 选中项排除在外：渐变底上的白字不能被 hover 的深色盖掉
     （与 WbPill / WbNav 的同款规则一致，漏了就会出现「选中的项一悬停文字变黑」） */
  &:hover:not(:disabled):not(.is-active) {
    color: var(--wb-color-text-1);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.wb-segmented__item.is-active {
  color: var(--wb-color-on-primary);
  font-weight: 600;
  background: var(--wb-gradient);
  box-shadow: 0 3px 10px var(--wb-glow);
}

.wb-segmented--sm .wb-segmented__item {
  height: 26px;
  padding: 0 11px;
  font-size: 12px;
}

.wb-segmented--lg .wb-segmented__item {
  height: 34px;
  padding: 0 18px;
  font-size: 13.5px;
}

/* ---- 窄屏：分段控件换下拉 ---- */

.wb-segmented__select {
  display: none;
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border-radius: 13px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  color: var(--wb-color-text-1);
}

.only-bp(xs, {
  .wb-segmented--native-hidden {
    display: none;
  }

  .wb-segmented__select {
    display: block;
  }
});
</style>
