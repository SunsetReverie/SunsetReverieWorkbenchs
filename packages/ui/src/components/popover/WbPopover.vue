<script setup lang="ts">
import { ref, watch } from 'vue';
import type { MaterialLevel } from '@workbench/shared';
import { useClickOutside } from '../../composables/useClickOutside';
import { useFloatingPosition, type Placement } from '../../composables/useFloatingPosition';

defineOptions({ name: 'WbPopover' });

interface Props {
  /** 双向绑定的展开状态 */
  modelValue?: boolean;
  /** 浮层位置 */
  placement?: Placement;
  /** 触发方式：click 点击 / hover 悬停 / manual 仅由外部控制 */
  trigger?: 'click' | 'hover' | 'manual';
  /** 材质档位（默认 strong —— 浮层要保证可读） */
  material?: MaterialLevel;
  /** 面板宽度 */
  width?: number | string;
  /** 与触发元素的间距 */
  offset?: number;
  /** 禁用（不响应触发，但 v-model 仍可外部打开） */
  disabled?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  placement: 'bottom-end',
  trigger: 'click',
  material: 'strong',
  width: 'auto',
  offset: 8,
  disabled: false,
});

const emit = defineEmits<{
  /** 展开状态变化 */
  'update:modelValue': [value: boolean];
  /** 已展开 */
  open: [];
  /** 已关闭 */
  close: [];
}>();

const triggerRef = ref<HTMLElement | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const placementRef = ref<Placement>(props.placement);

/** 是否展开 */
const isOpen = ref(props.modelValue);

/** hover 模式下「移出后延迟关闭」的计时器 */
let hoverTimer: number | null = null;

/** 面板宽度 */
const panelStyle = ref<Record<string, string>>({});

const floatingStyle = useFloatingPosition(triggerRef, panelRef, {
  placement: placementRef,
  active: isOpen,
  offset: props.offset,
});

// 外部 v-model 变化 → 同步内部状态
watch(
  () => props.modelValue,
  (value) => {
    isOpen.value = value;
  },
);

// placement / 宽度变化 → 同步到 ref 与样式
watch(
  () => props.placement,
  (value) => (placementRef.value = value),
);
watch(
  () => props.width,
  (value) => {
    panelStyle.value =
      typeof value === 'number'
        ? { width: `${value}px` }
        : value === 'auto'
          ? {}
          : { width: value };
  },
  { immediate: true },
);

/**
 * 设置展开状态并对外同步。
 * @param value 目标状态
 */
function setOpen(value: boolean): void {
  if (isOpen.value === value) return;
  isOpen.value = value;
  emit('update:modelValue', value);
  // 分开写而不是三元：emit 是按事件名重载的，传联合字面量无法通过类型检查
  if (value) emit('open');
  else emit('close');
}

/** 切换展开状态（供触发元素调用） */
function toggle(): void {
  if (props.disabled) return;
  setOpen(!isOpen.value);
}

/** 关闭 */
function close(): void {
  setOpen(false);
}

/** 清除 hover 的延迟关闭计时器 */
function clearHoverTimer(): void {
  if (hoverTimer !== null) {
    window.clearTimeout(hoverTimer);
    hoverTimer = null;
  }
}

/** 悬停进入（触发元素或面板） */
function onHoverEnter(): void {
  if (props.disabled || props.trigger !== 'hover') return;
  clearHoverTimer();
  setOpen(true);
}

/** 悬停离开：延迟关闭，留出鼠标从触发元素移到面板的时间 */
function onHoverLeave(): void {
  if (props.trigger !== 'hover') return;
  clearHoverTimer();
  hoverTimer = window.setTimeout(() => setOpen(false), 120);
}

/**
 * 点击触发元素。
 *
 * `manual` 模式不响应点击 —— 由调用方完全接管（例如右键菜单、程序化打开）。
 */
function onTriggerClick(): void {
  if (props.trigger !== 'click') return;
  toggle();
}

/**
 * 键盘操作：Enter / Space 切换，Esc 关闭。
 * 不处理的话 Popover 只能靠鼠标打开，键盘用户完全用不了。
 *
 * @param event 键盘事件
 */
function onTriggerKeydown(event: KeyboardEvent): void {
  if (props.disabled) return;
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    toggle();
  } else if (event.key === 'Escape') {
    close();
  }
}

// 点击外部关闭：**必须同时把触发元素与面板视为内部**，
// 否则点击触发元素会先被判为外部点击（关闭）再被自身事件切换（打开），表现为闪烁
useClickOutside([triggerRef, panelRef], {
  enabled: isOpen,
  escape: props.trigger !== 'manual',
  onClose: close,
});

defineExpose({ toggle, close, isOpen });
</script>

<template>
  <span
    ref="triggerRef"
    class="wb-popover__trigger"
    :aria-expanded="isOpen"
    @click="onTriggerClick"
    @keydown="onTriggerKeydown"
    @mouseenter="onHoverEnter"
    @mouseleave="onHoverLeave"
  >
    <slot name="trigger" :toggle="toggle" :active="isOpen" />
  </span>

  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="panelRef"
      class="wb-popover wb-glass"
      :class="`wb-popover--${material}`"
      :style="{ ...floatingStyle, ...panelStyle }"
      role="dialog"
      @mouseenter="onHoverEnter"
      @mouseleave="onHoverLeave"
    >
      <slot :close="close" />
    </div>
  </Teleport>
</template>

<style scoped lang="less">
.wb-popover__trigger {
  display: inline-flex;
  line-height: 1;
}

.wb-popover {
  z-index: @z-dropdown;
  padding: @space-2;
  border-radius: var(--wb-radius-md);
  animation: wb-popover-in @dur-fast @ease-out both;
}

/* 材质档位：默认 strong，但允许调用方降到 standard（如内嵌在卡片里的轻量浮层） */
.wb-popover--standard {
  .glass(standard);
}

.wb-popover--light {
  .glass(light);
}

@keyframes wb-popover-in {
  from {
    opacity: 0;
    transform: translateY(-6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
