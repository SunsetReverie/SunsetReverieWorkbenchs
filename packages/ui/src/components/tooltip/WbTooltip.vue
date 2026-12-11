<script setup lang="ts">
import { ref, useId } from 'vue';
import { useFloatingPosition, type Placement } from '../../composables/useFloatingPosition';

defineOptions({ name: 'WbTooltip' });

interface Props {
  /** 提示内容 */
  content: string;
  /** 位置，默认上方 */
  placement?: Placement;
  /** 无内容时不渲染浮层（避免空提示框） */
  disabled?: boolean;
  /** 显示延迟（毫秒），避免鼠标扫过时闪一堆提示 */
  delay?: number;
  /**
   * 键盘聚焦时是否显示提示。
   * 弹窗打开时会自动聚焦关闭按钮，这类程序化聚焦不该立刻弹提示。
   */
  showOnFocus?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  placement: 'top',
  disabled: false,
  delay: 120,
  showOnFocus: true,
});

const triggerRef = ref<HTMLElement | null>(null);
const floatingRef = ref<HTMLElement | null>(null);
const active = ref(false);
const placementRef = ref<Placement>(props.placement);

/** 与浮层关联的 id，供 aria-describedby 使用 */
const tooltipId = `wb-tooltip-${useId()}`;

/** 延迟计时器 */
let timer: number | null = null;

const floatingStyle = useFloatingPosition(triggerRef, floatingRef, {
  placement: placementRef,
  active,
  offset: 8,
});

/** 清除待显示的计时器 */
function clearTimer(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
}

/** 显示；同时同步 placement（props 可能变化） */
function show(): void {
  if (props.disabled || !props.content) return;
  clearTimer();
  placementRef.value = props.placement;
  timer = window.setTimeout(() => {
    active.value = true;
  }, props.delay);
}

/** 隐藏 */
function hide(): void {
  clearTimer();
  active.value = false;
}

/**
 * 聚焦时显示提示。
 *
 * 只做 hover 会让键盘用户完全拿不到信息 —— 而提示里往往放着图标按钮的语义
 * （「把这条加入收藏」），缺失时读屏与键盘用户就无从判断。
 */
function onFocus(): void {
  if (!props.showOnFocus) return;
  show();
}

/** 组合根事件：悬停 + 键盘聚焦 + 触摸长按后用 focus 兜底 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') hide();
}
</script>

<template>
  <span
    ref="triggerRef"
    class="wb-tooltip-trigger"
    @mouseenter="show"
    @mouseleave="hide"
    @focusin="onFocus"
    @focusout="hide"
    @keydown="onKeydown"
  >
    <slot :tooltip-id="tooltipId" />

    <Teleport to="body">
      <div
        v-if="active"
        :id="tooltipId"
        ref="floatingRef"
        class="wb-tooltip wb-glass"
        :style="floatingStyle"
        role="tooltip"
      >
        {{ content }}
      </div>
    </Teleport>
  </span>
</template>

<style scoped lang="less">
.wb-tooltip-trigger {
  display: inline-flex;
  /* 触发元素通常包着图标按钮，别让它产生额外行高 */
  line-height: 1;
}

.wb-tooltip {
  /* 提示框用「强」材质：它浮在所有内容之上，必须保证文字可读 */
  .glass(strong);

  z-index: @z-tooltip;
  max-width: 240px;
  padding: 6px 10px;
  border-radius: var(--wb-radius-sm);

  font-size: 12px;
  line-height: 1.5;
  color: var(--wb-color-text-1);
  text-align: left;

  /* 提示框不应拦截鼠标，否则会在触发元素上产生「闪烁」往复 */
  pointer-events: none;
  animation: wb-tooltip-in @dur-fast @ease-out both;
}

@keyframes wb-tooltip-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
