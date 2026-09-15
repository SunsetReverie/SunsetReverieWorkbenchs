<script setup lang="ts">
import WbIcon from '../icon/WbIcon.vue';
import type { Tone } from '../../types';

defineOptions({ name: 'WbTag' });

interface Props {
  /** 语义色；default 为中性色 */
  tone?: Tone;
  /** 是否可关闭（显示 × 按钮） */
  closable?: boolean;
  /** 尺寸 */
  size?: 'sm' | 'md';
}

const props = withDefaults(defineProps<Props>(), {
  tone: 'default',
  closable: false,
  size: 'md',
});

const emit = defineEmits<{
  /** 点击关闭按钮 */
  close: [];
}>();

/** 点击关闭按钮 */
function handleClose(event: MouseEvent): void {
  // 标签常整体可点（如筛选标签），关闭按钮不应触发外层行为
  event.stopPropagation();
  void props;
  emit('close');
}
</script>

<template>
  <span class="wb-tag" :class="[`wb-tag--${tone}`, `wb-tag--${size}`]">
    <slot />
    <button
      v-if="closable"
      class="wb-tag__close"
      type="button"
      aria-label="移除标签"
      @click="handleClose"
    >
      <WbIcon name="close" :size="11" :stroke-width="2.6" />
    </button>
  </span>
</template>

<style scoped lang="less">
/* 尺寸取自设计稿 .tag：高 22，圆角胶囊，字号 11 */
.wb-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;

  height: 22px;
  padding: 0 9px;
  border-radius: @radius-pill;

  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;

  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
  border: 1px solid var(--wb-glass-border-soft);
}

/* 语义色：用 color-mix 从单一色相派生底色与文字色，避免为每个色调写两套值 */
.wb-tag--blue {
  color: var(--wb-tone-blue);
  background: color-mix(in srgb, var(--wb-tone-blue) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-blue) 26%, transparent);
}
.wb-tag--purple {
  color: var(--wb-tone-purple);
  background: color-mix(in srgb, var(--wb-tone-purple) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-purple) 26%, transparent);
}
.wb-tag--pink {
  color: var(--wb-tone-pink);
  background: color-mix(in srgb, var(--wb-tone-pink) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-pink) 26%, transparent);
}
.wb-tag--green {
  color: var(--wb-tone-green);
  background: color-mix(in srgb, var(--wb-tone-green) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-green) 26%, transparent);
}
.wb-tag--orange {
  color: var(--wb-tone-orange);
  background: color-mix(in srgb, var(--wb-tone-orange) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-orange) 26%, transparent);
}
.wb-tag--red {
  color: var(--wb-tone-red);
  background: color-mix(in srgb, var(--wb-tone-red) 14%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-red) 26%, transparent);
}

.wb-tag--sm {
  height: 19px;
  padding: 0 7px;
  font-size: 10.5px;
}

.wb-tag__close {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  margin-right: -3px;
  border-radius: 50%;
  color: inherit;
  opacity: 0.7;

  .focus-ring();

  &:hover {
    opacity: 1;
    background: color-mix(in srgb, currentcolor 18%, transparent);
  }
}
</style>
