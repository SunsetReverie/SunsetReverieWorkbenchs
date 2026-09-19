<script setup lang="ts">
import { computed } from 'vue';
import WbIcon from '../icon/WbIcon.vue';

defineOptions({ name: 'WbCheckbox' });

interface Props {
  /** 双向绑定的勾选状态 */
  modelValue?: boolean;
  /**
   * 半选状态（如「部分子项已选」）。
   * 只影响展示，不参与值计算 —— 点一下会变成全选或全不选。
   */
  indeterminate?: boolean;
  /** 禁用 */
  disabled?: boolean;
  /** 行内文案 */
  label?: string;
  /** 尺寸 */
  size?: 'sm' | 'md';
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  indeterminate: false,
  disabled: false,
  label: '',
  size: 'md',
});

const emit = defineEmits<{
  /** 状态变化 */
  'update:modelValue': [value: boolean];
  /** 状态变化（附带事件，便于阻止冒泡） */
  change: [value: boolean];
}>();

/**
 * 勾选态。
 * 半选时也显示「已激活」的底色，否则用户会以为没选中任何东西。
 */
const isActive = computed(() => props.modelValue || props.indeterminate);

/**
 * 处理原生 input 变化。
 *
 * 这里用原生 `<input type="checkbox">`（视觉隐藏）+ label 包裹，
 * 而不是自己用 div + role="checkbox" 模拟 —— 后者的键盘行为、
 * 读屏播报、表单关联都要手写，很容易漏。
 *
 * @param event 原生 change 事件
 */
function handleChange(event: Event): void {
  const next = (event.target as HTMLInputElement).checked;
  emit('update:modelValue', next);
  emit('change', next);
}
</script>

<template>
  <label class="wb-checkbox" :class="[`wb-checkbox--${size}`, { 'is-disabled': disabled }]">
    <!-- 原生 input 承担语义与键盘行为，视觉上完全隐藏 -->
    <input
      class="visually-hidden"
      type="checkbox"
      :checked="modelValue"
      :disabled="disabled"
      @change="handleChange"
    />

    <span
      class="wb-checkbox__box"
      :class="{ 'is-active': isActive, 'is-indeterminate': indeterminate }"
    >
      <WbIcon :name="indeterminate ? 'minus' : 'check'" :size="14" :stroke-width="2.6" />
    </span>

    <span v-if="label || $slots.default" class="wb-checkbox__label">
      <slot>{{ label }}</slot>
    </span>
  </label>
</template>

<style scoped lang="less">
.wb-checkbox {
  display: inline-flex;
  align-items: center;
  gap: @space-2;

  cursor: pointer;
  font-size: 13px;
  color: var(--wb-color-text-2);
  user-select: none;

  /* 原生 input 视觉隐藏。模板里的 visually-hidden 类没有全局规则（只有
     mixins 里的同名 mixin），不套用的话原生蓝框会直接露出来 */
  input {
    .visually-hidden();
  }
}

.wb-checkbox.is-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* 尺寸取自设计稿 .check：22×22、圆角 8、1.5px 描边 */
.wb-checkbox__box {
  display: grid;
  place-items: center;
  flex: none;

  width: 22px;
  height: 22px;
  border-radius: 8px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1.5px solid var(--wb-color-border-neutral);

  transition:
    background @dur-base @ease-out,
    border-color @dur-base @ease-out,
    box-shadow @dur-base @ease-out;

  svg {
    color: var(--wb-color-on-primary);
    opacity: 0;
    transform: scale(0.4);
    transition:
      opacity @dur-base @ease-out,
      transform @dur-base @ease-out;
  }
}

.wb-checkbox__box.is-active {
  background: var(--wb-gradient);
  border-color: transparent;
  box-shadow: 0 4px 12px var(--wb-glow);

  svg {
    opacity: 1;
    transform: none;
  }
}

/* 焦点环画在自定义方块上：原生 input 被隐藏了，它自己的焦点环看不见 */
.wb-checkbox input:focus-visible + .wb-checkbox__box {
  outline: 2px solid var(--wb-color-primary);
  outline-offset: 2px;
}

.wb-checkbox__label {
  .truncate();
}

.wb-checkbox--sm {
  font-size: 12px;

  .wb-checkbox__box {
    width: 18px;
    height: 18px;
    border-radius: 6px;

    svg {
      width: 12px;
      height: 12px;
    }
  }
}

/* 触控档：整行高度抬到 44px，避免手指点不中 */
.only-bp(xs, {
  .wb-checkbox {
    min-height: @touch-target-min;
    padding-right: @space-2;
  }
});
.only-bp(sm, {
  .wb-checkbox {
    min-height: @touch-target-min;
    padding-right: @space-2;
  }
});
</style>
