<script setup lang="ts">
import { computed } from 'vue';
import type { ButtonVariant, Size } from '../../types';

defineOptions({ name: 'WbButton' });

interface Props {
  /** 变体：primary 渐变主按钮 / glass 玻璃按钮 / ghost 幽灵按钮 / warning 橙色提醒 / danger 危险操作 */
  variant?: ButtonVariant;
  /** 尺寸，默认 md（高度 40px，与设计稿 `.btn` 一致） */
  size?: Size;
  /** 是否占满父容器宽度 */
  block?: boolean;
  /** 加载中：同时禁用点击并显示内联 spinner */
  loading?: boolean;
  /** 原生 disabled */
  disabled?: boolean;
  /** 原生 type，submit 用于表单提交 */
  type?: 'button' | 'submit' | 'reset';
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'primary',
  size: 'md',
  block: false,
  loading: false,
  disabled: false,
  type: 'button',
});

const emit = defineEmits<{
  /** 点击（加载中与禁用时不触发） */
  click: [event: MouseEvent];
}>();

/** 是否处于不可交互状态 */
const isDisabled = computed(() => props.disabled || props.loading);

/**
 * 点击处理：不可交互时直接短路。
 * 用 `disabled` 属性本身也能拦住点击，但这里再短路一次是为了
 * 「禁用时点击仍可能冒泡到父级」的场景（如整行可点的列表）。
 *
 * @param event 原生鼠标事件
 */
function handleClick(event: MouseEvent): void {
  if (isDisabled.value) {
    event.stopPropagation();
    return;
  }
  emit('click', event);
}
</script>

<template>
  <button
    class="wb-button wb-glass"
    :class="[`wb-button--${variant}`, `wb-button--${size}`, { 'wb-button--block': block }]"
    :type="type"
    :disabled="isDisabled"
    :aria-busy="loading || undefined"
    @click="handleClick"
  >
    <!-- 内联 spinner：避免为一个小转圈再引一个组件 -->
    <svg v-if="loading" class="wb-button__spinner" viewBox="0 0 24 24" aria-hidden="true">
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        opacity=".25"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
      />
    </svg>
    <slot name="icon" />
    <span v-if="$slots.default" class="wb-button__label"><slot /></span>
  </button>
</template>

<style scoped lang="less">
/* 尺寸与圆角取自设计稿的 .btn / .btn-lg / .icon-btn */
.wb-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: @space-2;

  height: 40px;
  padding: 0 20px;
  border-radius: 14px;

  font-size: @font-body;
  font-weight: 600;
  white-space: nowrap;

  transition:
    transform @dur-fast @ease-out,
    filter @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out,
    color @dur-fast @ease-out;

  .focus-ring();

  &:not(:disabled):active {
    transform: scale(0.97);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
    transform: none;
    filter: none;
  }
}

/* ---- 变体 ---- */

.wb-button--primary {
  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  border: 0;
  box-shadow:
    var(--wb-shadow-btn),
    inset 0 1px 0 rgb(255 255 255 / 35%);

  &:not(:disabled):hover {
    filter: brightness(1.08);
    transform: translateY(-1px);
  }
}

.wb-button--glass {
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  box-shadow: var(--wb-shadow-sm);
  backdrop-filter: ~'blur(calc(@{mat-blur-xs} * var(--wb-glass-scale)))';
  -webkit-backdrop-filter: ~'blur(calc(@{mat-blur-xs} * var(--wb-glass-scale)))';

  &:not(:disabled):hover {
    transform: translateY(-1px);
  }
}

.wb-button--ghost {
  color: var(--wb-color-text-2);
  background: transparent;
  border: 0;

  &:not(:disabled):hover {
    color: var(--wb-color-primary);
  }
}

.wb-button--warning {
  background: var(--wb-color-warning);
  color: var(--wb-color-on-warning);
  border: 0;
  box-shadow: 0 4px 12px color-mix(in srgb, var(--wb-color-warning) 28%, transparent);

  &:not(:disabled):hover {
    filter: brightness(1.04);
    transform: translateY(-1px);
  }
}

.wb-button--danger {
  background: linear-gradient(
    135deg,
    var(--wb-color-danger),
    color-mix(in srgb, var(--wb-color-danger) 78%, #000)
  );
  color: var(--wb-color-on-primary);
  border: 0;
  box-shadow:
    0 6px 16px color-mix(in srgb, var(--wb-color-danger) 35%, transparent),
    inset 0 1px 0 rgb(255 255 255 / 30%);

  &:not(:disabled):hover {
    filter: brightness(1.06);
    transform: translateY(-1px);
  }
}

/* ---- 尺寸 ---- */

.wb-button--sm {
  height: 34px;
  padding: 0 14px;
  border-radius: @radius-sm;
  font-size: 13px;
}

.wb-button--lg {
  height: 46px;
  padding: 0 24px;
  border-radius: @radius-md;
  font-size: 15px;
}

.wb-button--block {
  width: 100%;
}

/* ---- 加载态 ---- */

.wb-button__spinner {
  width: 16px;
  height: 16px;
  animation: wb-button-spin 0.8s linear infinite;
}

.wb-button__label {
  .truncate();
}

@keyframes wb-button-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 触控档：把矮按钮抬高到 44px 的可点下限（移动与平板） */
.only-bp(xs, {
  .wb-button--sm {
    min-height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-button--sm {
    min-height: @touch-target-min;
  }
});
.only-bp(md, {
  .wb-button--sm {
    min-height: @touch-target-min;
  }
});
</style>
