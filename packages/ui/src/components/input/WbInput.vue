<script setup lang="ts">
import { computed, ref } from 'vue';
import WbIcon from '../icon/WbIcon.vue';
import type { IconName } from '../../icons/icons';
import type { Size } from '../../types';

defineOptions({ name: 'WbInput' });

interface Props {
  /** 双向绑定的值 */
  modelValue?: string;
  /** 占位提示 */
  placeholder?: string;
  /** 原生 input type */
  type?: 'text' | 'password' | 'email' | 'search' | 'url' | 'number' | 'time';
  /** 尺寸 */
  size?: Size;
  /** 禁用 */
  disabled?: boolean;
  /** 只读（可聚焦、可复制，但不可编辑） */
  readonly?: boolean;
  /** 校验失败态 */
  invalid?: boolean;
  /** 前置图标 */
  icon?: IconName;
  /** 是否可一键清空 */
  clearable?: boolean;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
  /** 原生 autocomplete，密码框建议显式传 current-password */
  autocomplete?: string;
  /** 最大长度 */
  maxlength?: number;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '',
  type: 'text',
  size: 'md',
  disabled: false,
  readonly: false,
  invalid: false,
  clearable: false,
  autocomplete: 'off',
});

const emit = defineEmits<{
  /** 值变化 */
  'update:modelValue': [value: string];
  /** 按下回车 */
  enter: [];
  /** 聚焦 */
  focus: [event: FocusEvent];
  /** 失焦 */
  blur: [event: FocusEvent];
  /** 点击清空按钮 */
  clear: [];
}>();

const inputRef = ref<HTMLInputElement | null>(null);

/** 是否显示清空按钮：仅在有值、可清空、且未禁用时出现 */
const showClear = computed(() => props.clearable && !props.disabled && props.modelValue.length > 0);

/** 密码框的显隐切换状态 */
const passwordVisible = ref(false);

/** 计算实际生效的 input type（密码框支持显隐切换） */
const resolvedType = computed(() => {
  if (props.type === 'password') return passwordVisible.value ? 'text' : 'password';
  return props.type;
});

/**
 * 输入处理：向上抛出 update:modelValue。
 * @param event 原生 input 事件
 */
function handleInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLInputElement).value);
}

/** 清空值并把焦点还给输入框（否则用户还要再点一次） */
function handleClear(): void {
  emit('update:modelValue', '');
  emit('clear');
  inputRef.value?.focus();
}

/** 切换密码显隐 */
function togglePasswordVisible(): void {
  passwordVisible.value = !passwordVisible.value;
}

/**
 * 聚焦到原生输入框。
 *
 * 之所以要显式暴露而不是让调用方写 `autofocus`：
 * 本组件的根节点是包裹用的 div，且没有透传 attrs ——
 * 外部传的 `autofocus` 会落在那个 div 上，**不报错也不生效**。
 * 这类静默失效靠肉眼完全看不出来，只能从接口上避免。
 */
function focus(): void {
  inputRef.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div
    class="wb-input"
    :class="[`wb-input--${size}`, { 'wb-input--disabled': disabled, 'wb-input--invalid': invalid }]"
  >
    <WbIcon v-if="icon" class="wb-input__icon" :name="icon" :size="16" />

    <input
      ref="inputRef"
      class="wb-input__native"
      :type="resolvedType"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :autocomplete="autocomplete"
      :maxlength="maxlength"
      :aria-label="ariaLabel || placeholder"
      :aria-invalid="invalid || undefined"
      @input="handleInput"
      @keyup.enter="emit('enter')"
      @focus="emit('focus', $event)"
      @blur="emit('blur', $event)"
    />

    <button
      v-if="type === 'password'"
      class="wb-input__action"
      type="button"
      :aria-label="passwordVisible ? '隐藏密码' : '显示密码'"
      @click="togglePasswordVisible"
    >
      <WbIcon :name="passwordVisible ? 'eye-off' : 'eye'" :size="15" />
    </button>

    <button
      v-if="showClear"
      class="wb-input__action"
      type="button"
      aria-label="清空"
      @click="handleClear"
    >
      <WbIcon name="close" :size="14" />
    </button>

    <!--
      后缀插槽：渲染在输入框内部右缘、动作按钮之后。
      用于「⌘K / Esc」这类快捷键提示或单位后缀 —— 它们属于输入框的一部分，
      外挂到旁边会显得突兀（设计稿的搜索框就是把 .kbd 放在框内的）。
    -->
    <slot name="suffix" />
  </div>
</template>

<style scoped lang="less">
.wb-input {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 42px;
  padding: 0 14px;
  border-radius: 13px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent);

  transition:
    border-color @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  /* 聚焦环：用 color-mix 跟随强调色，切配色时自动联动 */
  &:focus-within {
    border-color: color-mix(in srgb, var(--wb-color-primary) 62%, transparent);
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 4px color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }
}

.wb-input__icon {
  color: var(--wb-color-text-3);
  flex: none;
}

.wb-input__native {
  flex: 1;
  min-width: 0;
  height: 100%;
  color: var(--wb-color-text-1);

  &::placeholder {
    color: var(--wb-color-text-3);
  }

  /* 去掉 Chrome 的搜索框清除按钮，避免与自研的清空按钮重复 */
  &::-webkit-search-cancel-button {
    appearance: none;
  }

  /* Edge 会在密码框右侧画一个自带的「小眼睛」显隐按钮，
     与自研的显隐切换重复（用户会看到两个图标），必须隐藏 */
  &::-ms-reveal,
  &::-ms-clear {
    display: none;
  }
}

.wb-input__action {
  display: grid;
  place-items: center;
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: @radius-sm;
  color: var(--wb-color-text-3);

  transition: color @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* ---- 状态 ---- */

.wb-input--disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.wb-input--invalid {
  border-color: color-mix(in srgb, var(--wb-color-danger) 62%, transparent);

  &:focus-within {
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 4px color-mix(in srgb, var(--wb-color-danger) 16%, transparent);
  }
}

/* ---- 尺寸 ---- */

.wb-input--sm {
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
}

.wb-input--lg {
  height: 48px;
  padding: 0 16px;
  font-size: 15px;
}

/* 触控档：输入框高度抬到 44px 以上 */
.only-bp(xs, {
  .wb-input--sm {
    height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-input--sm {
    height: @touch-target-min;
  }
});
</style>
