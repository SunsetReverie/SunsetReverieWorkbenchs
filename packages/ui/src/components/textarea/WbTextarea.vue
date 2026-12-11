<script setup lang="ts">
import { ref } from 'vue';
import type { Size } from '../../types';

defineOptions({ name: 'WbTextarea' });

interface Props {
  /** 双向绑定的值 */
  modelValue?: string;
  /** 占位提示 */
  placeholder?: string;
  /** 可见行数（决定初始高度） */
  rows?: number;
  /** 尺寸 */
  size?: Size;
  /** 禁用 */
  disabled?: boolean;
  /** 只读（可聚焦、可复制，但不可编辑） */
  readonly?: boolean;
  /** 校验失败态 */
  invalid?: boolean;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
  /** 最大长度 */
  maxlength?: number;
  /**
   * 是否允许用户纵向拖拽调整高度。
   *
   * 默认允许（长文本编辑时用户常需要拉开看全）。
   * 表单里多列并排、或高度需要可预测时传 `false` ——
   * 否则用户拖一次就把整块布局顶歪了。
   */
  resizable?: boolean;
}

// 不赋值给变量：模板里直接用 prop 名，脚本里没有需要读 props 的地方，
// 留个没人用的变量只会招来 lint 报错
withDefaults(defineProps<Props>(), {
  modelValue: '',
  placeholder: '',
  rows: 3,
  size: 'md',
  disabled: false,
  readonly: false,
  invalid: false,
  resizable: true,
});

const emit = defineEmits<{
  /** 值变化 */
  'update:modelValue': [value: string];
  /** 聚焦 */
  focus: [event: FocusEvent];
  /** 失焦 */
  blur: [event: FocusEvent];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);

/**
 * 输入处理：向上抛出 update:modelValue。
 * @param event 原生 input 事件
 */
function handleInput(event: Event): void {
  emit('update:modelValue', (event.target as HTMLTextAreaElement).value);
}

/**
 * 聚焦到原生文本域。
 *
 * 与 WbInput 同理：本组件根节点是包裹用的 div 且未透传 attrs，
 * 外部传的 `autofocus` 会落在那个 div 上 —— **不报错也不生效**。
 * 因此聚焦必须走这个方法（见设计文档 §6.3 红线 6）。
 */
function focus(): void {
  textareaRef.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div
    class="wb-textarea"
    :class="[
      `wb-textarea--${size}`,
      {
        'wb-textarea--disabled': disabled,
        'wb-textarea--invalid': invalid,
        'wb-textarea--fixed': !resizable,
      },
    ]"
  >
    <textarea
      ref="textareaRef"
      class="wb-textarea__native"
      :value="modelValue"
      :rows="rows"
      :placeholder="placeholder"
      :disabled="disabled"
      :readonly="readonly"
      :maxlength="maxlength"
      :aria-label="ariaLabel || placeholder"
      :aria-invalid="invalid || undefined"
      @input="handleInput"
      @focus="emit('focus', $event)"
      @blur="emit('blur', $event)"
    />
  </div>
</template>

<style scoped lang="less">
/*
  外观与 WbInput 同一套玻璃语言（背景、圆角、聚焦环），
  这样表单里单行与多行字段并排时不会看起来像两个体系。
*/
.wb-textarea {
  width: 100%;
  padding: 10px 14px;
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

.wb-textarea__native {
  display: block;
  width: 100%;

  /* 只放开纵向：横向拉伸会把表单布局撑破 */
  resize: vertical;

  /* 原生 textarea 不继承字体，必须显式声明，否则会掉回系统等宽字体 */
  font-family: var(--wb-font-family);
  font-size: 14px;
  line-height: 1.6;
  color: var(--wb-color-text-1);

  background: none;
  border: none;
  outline: none;

  &::placeholder {
    color: var(--wb-color-text-3);
  }
}

/* ---- 状态 ---- */

.wb-textarea--disabled {
  opacity: 0.55;
  cursor: not-allowed;

  /* 禁用了还能拖动改高度会让人以为字段可用 */
  .wb-textarea__native {
    resize: none;
    cursor: not-allowed;
  }
}

.wb-textarea--invalid {
  border-color: color-mix(in srgb, var(--wb-color-danger) 62%, transparent);

  &:focus-within {
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 4px color-mix(in srgb, var(--wb-color-danger) 16%, transparent);
  }
}

.wb-textarea--fixed .wb-textarea__native {
  resize: none;
}

/* ---- 尺寸 ---- */

.wb-textarea--sm {
  padding: 8px 12px;

  .wb-textarea__native {
    font-size: 13px;
  }
}

.wb-textarea--lg {
  padding: 12px 16px;

  .wb-textarea__native {
    font-size: 15px;
  }
}
</style>
