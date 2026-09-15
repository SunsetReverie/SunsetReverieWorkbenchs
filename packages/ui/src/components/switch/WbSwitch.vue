<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'WbSwitch' });

interface Props {
  /** 双向绑定的开关状态 */
  modelValue?: boolean;
  /** 禁用 */
  disabled?: boolean;
  /** 无障碍标签（无可见 label 时必须提供） */
  label?: string;
  /** 尺寸 */
  size?: 'sm' | 'md';
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  disabled: false,
  size: 'md',
});

const emit = defineEmits<{
  /** 状态变化 */
  'update:modelValue': [value: boolean];
  /** 状态变化（附带事件，便于阻止冒泡） */
  change: [value: boolean];
}>();

/** 无障碍角色：用原生 checkbox 而非 div，键盘与读屏软件都能正确识别 */
const role = computed(() => 'switch' as const);

/**
 * 切换状态。
 * @param event 原生点击事件（用于在禁用时阻止冒泡）
 */
function toggle(event: MouseEvent): void {
  if (props.disabled) {
    event.stopPropagation();
    return;
  }
  const next = !props.modelValue;
  emit('update:modelValue', next);
  emit('change', next);
}
</script>

<template>
  <button
    class="wb-switch"
    :class="[`wb-switch--${size}`, { 'wb-switch--on': modelValue }]"
    type="button"
    :role="role"
    :aria-checked="modelValue"
    :aria-label="label"
    :disabled="disabled"
    @click="toggle"
  >
    <span class="wb-switch__knob" />
  </button>
</template>

<style scoped lang="less">
/* 尺寸取自设计稿 .switch：46×27，滑块 21px */
.wb-switch {
  position: relative;
  flex: none;

  width: 46px;
  height: 27px;
  border-radius: @radius-pill;

  background: var(--wb-color-track);
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    background @dur-base @ease-out,
    box-shadow @dur-base @ease-out;

  .focus-ring();

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.wb-switch__knob {
  position: absolute;
  top: 2px;
  left: 2px;

  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: var(--wb-color-knob);
  box-shadow: var(--wb-shadow-knob);

  transition: transform @dur-base @ease-out;
}

.wb-switch--on {
  background: var(--wb-gradient);
  border-color: transparent;
  box-shadow: 0 4px 12px var(--wb-glow);

  /* 位移量与尺寸联动，避免用 margin 导致抖动 */
  .wb-switch__knob {
    transform: translateX(19px);
  }
}

.wb-switch--sm {
  width: 38px;
  height: 22px;

  .wb-switch__knob {
    width: 16px;
    height: 16px;
  }

  &.wb-switch--on .wb-switch__knob {
    transform: translateX(16px);
  }
}

/* 触控档：开关本体太小时给一圈不可见的额外热区 */
.only-bp(xs, {
  .wb-switch {
    min-height: @touch-target-min;
    min-width: 56px;
  }
});
.only-bp(sm, {
  .wb-switch {
    min-height: @touch-target-min;
    min-width: 56px;
  }
});
</style>
