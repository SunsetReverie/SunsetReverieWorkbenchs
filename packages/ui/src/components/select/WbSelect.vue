<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import WbIcon from '../icon/WbIcon.vue';
import WbPopover from '../popover/WbPopover.vue';
import type { Option, Size } from '../../types';

defineOptions({ name: 'WbSelect' });

interface Props {
  /** 双向绑定的值（对应 option.value） */
  modelValue?: string;
  /** 选项列表 */
  options?: Array<Option<string>>;
  /** 未选中时的占位提示 */
  placeholder?: string;
  /** 尺寸 */
  size?: Size;
  /** 禁用 */
  disabled?: boolean;
  /** 校验失败态 */
  invalid?: boolean;
  /** 无障碍标签（无可见 label 时必填） */
  ariaLabel?: string;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  options: () => [],
  placeholder: '请选择',
  size: 'md',
  disabled: false,
  invalid: false,
  ariaLabel: '',
});

const emit = defineEmits<{
  /** 值变化 */
  'update:modelValue': [value: string];
  /** 选中某一项（值未变化时不触发） */
  change: [value: string];
}>();

/** 实例计数：生成 DOM id 用（listbox 与 option 的 id 关联必须全局唯一） */
let instanceCount = 0;

/** 生成下一个实例的 DOM id 前缀 */
function nextUid(): string {
  instanceCount += 1;
  return `wb-select-${instanceCount}`;
}

const uid = nextUid();

/** 浮层展开状态（与 WbPopover 双向同步） */
const open = ref(false);

/** 键盘导航的高亮下标（-1 = 无高亮） */
const activeIndex = ref(-1);

/** 触发器元素（展开时测量浮层宽度用） */
const fieldRef = ref<HTMLButtonElement | null>(null);

/** 列表容器（高亮项滚动定位用） */
const listRef = ref<HTMLUListElement | null>(null);

/**
 * 浮层宽度：**至少与触发器同宽**，选项更长时自动撑宽（上限 420px，超出省略）。
 *
 * 不能钉死为触发器宽度：表单里触发器常被同行按钮挤压（如模型行的
 * 「获取模型」），长选项（火山引擎的模型名动辄 30+ 字符）会被截成
 * "douba…" 根本读不了。`max-content` 参与数学函数在 Chromium / Firefox
 * 均已支持；不支持时声明失效回落 auto，行为退化为内容自适应。
 */
const panelWidth = ref<string>('auto');

/** 当前选中的选项 */
const selectedOption = computed(() =>
  props.options.find((item) => item.value === props.modelValue),
);

/** 可选（未禁用）选项的下标：键盘导航只在它们之间移动 */
const enabledIndexes = computed(() =>
  props.options.map((item, index) => (item.disabled ? -1 : index)).filter((index) => index >= 0),
);

/**
 * 选中一个选项并关闭浮层。
 *
 * 先关面板再抛事件：与 WbDropdown 同理，「点击后弹确认框」这类流程
 * 不能让面板还悬在上面。
 *
 * @param option 被选中的选项
 */
function selectOption(option: Option<string>): void {
  if (option.disabled) return;
  open.value = false;
  if (option.value !== props.modelValue) {
    emit('update:modelValue', option.value);
    emit('change', option.value);
  }
}

/**
 * 把高亮项滚动到可视区。
 *
 * 用 children 下标而不是给每项挂 ref：选项列表是纯 v-for 渲染，
 * 下标与 options 严格一一对应，额外建 ref 数组只会多一份要同步的状态。
 */
function scrollActiveIntoView(): void {
  const item = listRef.value?.children[activeIndex.value] as HTMLElement | undefined;
  item?.scrollIntoView({ block: 'nearest' });
}

/**
 * 按方向移动高亮（在未禁用的选项间循环）。
 *
 * @param delta 移动步长（1 向下 / -1 向上）
 */
function stepActive(delta: number): void {
  if (enabledIndexes.value.length === 0) return;

  const currentPos = enabledIndexes.value.indexOf(activeIndex.value);
  // 当前没有高亮时：向下从第一项开始，向上从最后一项开始
  const nextPos =
    currentPos === -1
      ? delta > 0
        ? 0
        : enabledIndexes.value.length - 1
      : (currentPos + delta + enabledIndexes.value.length) % enabledIndexes.value.length;
  activeIndex.value = enabledIndexes.value[nextPos]!;
  scrollActiveIntoView();
}

// 展开时：测量浮层宽度、初始化高亮到选中项（无选中则第一可用项），并滚进可视区
watch(open, (value) => {
  if (!value) return;
  // 面板宽 = max(触发器宽, min(内容自然宽, 420px))
  panelWidth.value = `max(${fieldRef.value?.offsetWidth ?? 220}px, min(max-content, 420px))`;
  const selectedIndex = props.options.findIndex((item) => item.value === props.modelValue);
  activeIndex.value = selectedIndex >= 0 ? selectedIndex : (enabledIndexes.value[0] ?? -1);
  void nextTick(scrollActiveIntoView);
});

/**
 * 触发器的键盘交互。
 *
 * 事件在这里**就地消费并阻止冒泡**：外层 WbPopover 也监听了
 * Enter / Space（切换开合），不拦截的话展开状态按 Enter 会先被它关掉，
 * 「选中高亮项」就永远执行不到 —— 这类双重处理不会报错，只会让某个
 * 键的表现悄悄变成另一个意思。
 *
 * @param event 键盘事件
 */
function onFieldKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;

  // 关闭状态：方向键 / Enter / Space 都能展开（对齐原生 select 的习惯）
  if (!open.value) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      open.value = true;
    }
    return;
  }

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      stepActive(1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      stepActive(-1);
      break;
    case 'Enter':
    case ' ':
      event.preventDefault();
      event.stopPropagation();
      if (activeIndex.value >= 0) selectOption(props.options[activeIndex.value]!);
      break;
    case 'Escape':
      // 就地关闭并拦截，不让 WbPopover 再处理一遍
      event.stopPropagation();
      open.value = false;
      break;
    case 'Tab':
      // 焦点要离开：收起浮层，但不抢走焦点移动本身
      open.value = false;
      break;
  }
}
</script>

<template>
  <!--
    必须包一层真实 DOM：WbPopover 是多根组件（trigger + Teleport），
    Vue 不会向它透传 class，写在它上面的 class 会被静默丢弃。
    这层 div 是 attrs 落点，也是 width:100% 的生效载体——
    没有它，触发器（inline-flex）会按内容自然宽度溢出任何外部宽度约束。
  -->
  <div class="wb-select">
    <WbPopover
      v-model="open"
      trigger="click"
      placement="bottom-start"
      :width="panelWidth"
      :disabled="disabled"
    >
      <template #trigger>
        <button
          ref="fieldRef"
          type="button"
          class="wb-select__field"
          :class="[`wb-select--${size}`, { 'wb-select--invalid': invalid, 'is-open': open }]"
          :disabled="disabled"
          :aria-label="ariaLabel || placeholder"
          aria-haspopup="listbox"
          :aria-expanded="open"
          :aria-controls="uid"
          @keydown="onFieldKeydown"
        >
          <span class="wb-select__label" :class="{ 'is-placeholder': !selectedOption }">
            <span
              v-if="selectedOption?.dotColor"
              class="wb-select__dot"
              :style="{ background: selectedOption.dotColor }"
              aria-hidden="true"
            />
            {{ selectedOption?.label ?? placeholder }}
          </span>
          <WbIcon class="wb-select__chevron" name="chevron-down" :size="15" />
        </button>
      </template>

      <ul
        v-if="options.length > 0"
        :id="uid"
        ref="listRef"
        class="wb-select__list"
        role="listbox"
        :aria-label="ariaLabel || placeholder"
        :aria-activedescendant="activeIndex >= 0 ? `${uid}-opt-${activeIndex}` : undefined"
      >
        <li
          v-for="(option, index) in options"
          :id="`${uid}-opt-${index}`"
          :key="option.value"
          class="wb-select__option"
          :class="{
            'is-selected': option.value === modelValue,
            'is-active': index === activeIndex,
            'is-disabled': option.disabled,
          }"
          role="option"
          :aria-selected="option.value === modelValue"
          :aria-disabled="option.disabled || undefined"
          @click="selectOption(option)"
          @mousemove="activeIndex = index"
        >
          <span
            v-if="option.dotColor"
            class="wb-select__dot"
            :style="{ background: option.dotColor }"
            aria-hidden="true"
          />
          <span class="wb-select__option-label">{{ option.label }}</span>
          <WbIcon
            v-if="option.value === modelValue"
            class="wb-select__check"
            name="check"
            :size="14"
          />
        </li>
      </ul>
      <div v-else class="wb-select__empty">暂无选项</div>
    </WbPopover>
  </div>
</template>

<style scoped lang="less">
/* 真实根元素（见模板注释）：撑满父容器宽度，外部定宽（如 200px）时随之收缩 */
.wb-select {
  display: flex;
  width: 100%;
}

/*
 * WbPopover 的触发包裹层是 inline-flex（宽度 = 内容自然宽）。不撑满的话，
 * __field 的 width:100% 相对「内容宽」解析会落空（百分比循环 → max-content），
 * 长模型名直接溢出外部宽度约束、盖住相邻按钮。WbPopover 自身样式未声明
 * width，这里补 100% 无优先级冲突。
 */
.wb-select :deep(.wb-popover__trigger) {
  width: 100%;
}

/* ---- 触发器：外观对齐 WbInput，保持表单控件的视觉一致 ---- */
.wb-select__field {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 42px;
  padding: 0 14px;
  border-radius: 13px;
  text-align: left;
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
  box-shadow: 0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent);

  transition:
    border-color @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  &:focus-visible {
    border-color: color-mix(in srgb, var(--wb-color-primary) 62%, transparent);
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 4px color-mix(in srgb, var(--wb-color-primary) 16%, transparent);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

.wb-select__label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--wb-color-text-1);

  &.is-placeholder {
    color: var(--wb-color-text-3);
  }
}

.wb-select__chevron {
  flex: none;
  color: var(--wb-color-text-3);
  transition: transform @dur-fast @ease-out;
}

/* 展开时箭头翻转，给出「面板在下方」的方向暗示 */
.wb-select__field.is-open .wb-select__chevron {
  transform: rotate(180deg);
}

.wb-select--invalid .wb-select__field {
  border-color: color-mix(in srgb, var(--wb-color-danger) 62%, transparent);

  &:focus-visible {
    box-shadow:
      0 1px 4px color-mix(in srgb, var(--wb-color-text-1) 12%, transparent),
      0 0 0 4px color-mix(in srgb, var(--wb-color-danger) 16%, transparent);
  }
}

/* ---- 下拉菜单 ---- */
.wb-select__list {
  max-height: 264px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;

  .no-scrollbar();
}

.wb-select__option {
  display: flex;
  align-items: center;
  gap: @space-2;

  padding: 8px 10px;
  border-radius: @radius-sm;
  font-size: 13px;
  color: var(--wb-color-text-1);
  cursor: pointer;

  transition: background @dur-fast @ease-out;

  &.is-active {
    background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  }

  &.is-selected {
    color: var(--wb-color-primary);
    font-weight: 600;
  }

  &.is-disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

.wb-select__dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
}

.wb-select__option-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wb-select__check {
  flex: none;
}

.wb-select__empty {
  padding: 10px;
  font-size: 12px;
  color: var(--wb-color-text-3);
  text-align: center;
}

/* ---- 尺寸（与 WbInput 三档对齐） ---- */
.wb-select--sm .wb-select__field {
  height: 36px;
  padding: 0 12px;
  font-size: 13px;
}

.wb-select--lg .wb-select__field {
  height: 48px;
  padding: 0 16px;
  font-size: 15px;
}

/* 触控档：输入控件高度抬到 44px 以上 */
.only-bp(xs, {
  .wb-select--sm .wb-select__field {
    height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-select--sm .wb-select__field {
    height: @touch-target-min;
  }
});
</style>
