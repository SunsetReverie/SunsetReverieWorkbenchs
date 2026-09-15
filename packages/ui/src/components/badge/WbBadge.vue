<script setup lang="ts">
import type { Tone } from '../../types';

defineOptions({ name: 'WbBadge' });

interface Props {
  /** 语义色 */
  tone?: Tone;
  /** 是否显示前置圆点（设计稿的「● 进行中」形态） */
  dot?: boolean;
}

withDefaults(defineProps<Props>(), {
  tone: 'default',
  dot: false,
});
</script>

<template>
  <span class="wb-badge" :class="`wb-badge--${tone}`">
    <span v-if="dot" class="wb-badge__dot" />
    <slot />
  </span>
</template>

<style scoped lang="less">
/* 尺寸取自设计稿 .badge：高 22，字号 11/600，边框跟随强调色 */
.wb-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;

  height: 22px;
  padding: 0 10px;
  border-radius: @radius-pill;

  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;

  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--wb-color-primary) 28%, transparent);
}

.wb-badge__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentcolor;
}

.wb-badge--green {
  color: var(--wb-tone-green);
  background: color-mix(in srgb, var(--wb-tone-green) 12%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-green) 28%, transparent);
}

.wb-badge--orange {
  color: var(--wb-tone-orange);
  background: color-mix(in srgb, var(--wb-tone-orange) 12%, transparent);
  border-color: color-mix(in srgb, var(--wb-tone-orange) 28%, transparent);
}

.wb-badge--red {
  color: var(--wb-color-danger);
  background: color-mix(in srgb, var(--wb-color-danger) 12%, transparent);
  border-color: color-mix(in srgb, var(--wb-color-danger) 25%, transparent);
}

.wb-badge--default {
  color: var(--wb-color-text-3);
  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  border-color: var(--wb-glass-border-soft);
}
</style>
