<script setup lang="ts">
import WbIcon from '../icon/WbIcon.vue';
import WbTooltip from '../tooltip/WbTooltip.vue';
import type { IconName } from '../../icons/icons';
import type { Size } from '../../types';

defineOptions({ name: 'WbIconButton' });

interface Props {
  /** 图标名 */
  icon: IconName;
  /**
   * 无障碍标签。
   * 图标按钮**必须**提供 —— 视觉上没有文字，读屏软件只能靠它。
   */
  label: string;
  /** 尺寸，默认 md（38px，与设计稿 `.icon-btn` 一致） */
  size?: Size;
  /** 是否处于选中态（如配色按钮已激活） */
  active?: boolean;
  /** 禁用 */
  disabled?: boolean;
  /**
   * 悬停 / 键盘聚焦的提示文案（WbTooltip 渲染）。
   * 不传时用 label 作为提示文案 —— 图标按钮不再出现浏览器原生 title。
   */
  tooltip?: string;
  /** 键盘聚焦时是否弹出提示；弹窗自动聚焦场景传 false */
  tooltipOnFocus?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  active: false,
  disabled: false,
  tooltipOnFocus: true,
});

const emit = defineEmits<{
  /** 点击 */
  click: [event: MouseEvent];
}>();

/** 图标尺寸随按钮尺寸联动 */
const iconSize = { sm: 15, md: 17, lg: 19 } as const;

/**
 * 点击处理：禁用时短路，避免冒泡触发父级行为。
 * @param event 原生鼠标事件
 */
function handleClick(event: MouseEvent): void {
  if (props.disabled) {
    event.stopPropagation();
    return;
  }
  emit('click', event);
}
</script>

<template>
  <!--
    所有图标按钮统一走 WbTooltip：原生 title 延迟长、样式不可控。
    不传 tooltip 时用 label 兜底，保证迁移前依赖原生 title 的使用处也有提示。
  -->
  <WbTooltip :content="tooltip ?? label" :show-on-focus="tooltipOnFocus">
    <template #default="{ tooltipId }">
      <button
        class="wb-icon-button wb-glass"
        :class="[`wb-icon-button--${size}`, { 'wb-icon-button--active': active }]"
        type="button"
        :disabled="disabled"
        :aria-label="label"
        :aria-describedby="tooltipId"
        :aria-pressed="active || undefined"
        @click="handleClick"
      >
        <WbIcon :name="icon" :size="iconSize[size]" />
      </button>
    </template>
  </WbTooltip>
</template>

<style scoped lang="less">
.wb-icon-button {
  display: grid;
  place-items: center;
  flex: none;

  width: 38px;
  height: 38px;
  border-radius: 14px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    transform @dur-fast @ease-out,
    color @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  .focus-ring();

  &:not(:disabled):hover {
    transform: translateY(-2px);
    color: var(--wb-color-primary);
  }

  &:not(:disabled):active {
    transform: translateY(0) scale(0.96);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
}

.wb-icon-button--active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
  border-color: transparent;
  box-shadow:
    0 6px 18px var(--wb-glow),
    inset 0 1px 0 rgb(255 255 255 / 35%);
}

/*
 * 选中态悬停时保持图标为 on-primary（白）。
 *
 * 不写这条的话，`:hover` 的 `color` 会赢 —— 它的特异性是
 * `.wb-icon-button:not(:disabled):hover`（三个类级别），高于
 * `.wb-icon-button--active`（一个类级别），于是鼠标一移上去，
 * 图标就从白色掉回主题色，在渐变底上等于看不清。
 */
.wb-icon-button--active:not(:disabled):hover {
  color: var(--wb-color-on-primary);
}

.wb-icon-button--sm {
  width: 32px;
  height: 32px;
  border-radius: @radius-sm;
}

.wb-icon-button--lg {
  width: 44px;
  height: 44px;
  border-radius: @radius-md;
}

/* 触控档：图标按钮是「手指点不准」的头号重灾区，必须放大到 44px */
.only-bp(xs, {
  .wb-icon-button:not(.wb-icon-button--lg) {
    width: @touch-target-min;
    height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-icon-button:not(.wb-icon-button--lg) {
    width: @touch-target-min;
    height: @touch-target-min;
  }
});
.only-bp(md, {
  .wb-icon-button:not(.wb-icon-button--lg) {
    width: @touch-target-min;
    height: @touch-target-min;
  }
});
</style>
