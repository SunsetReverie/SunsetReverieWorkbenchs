<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'WbSkeleton' });

interface Props {
  /** 形态：文本行 / 矩形 / 圆形 */
  variant?: 'text' | 'rect' | 'circle';
  /** 宽度（数字按 px，字符串原样） */
  width?: number | string;
  /** 高度（数字按 px，字符串原样） */
  height?: number | string;
  /** 文本形态的行数；> 1 时最后一行自动缩短 */
  lines?: number;
  /** 是否播放入微光动画（`prefers-reduced-motion` 下会自动关闭） */
  animated?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'text',
  width: '100%',
  height: undefined,
  lines: 1,
  animated: true,
});

/** 数字补 px，字符串原样透传 */
function toSize(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'number' ? `${value}px` : value;
}

/** 行高尺寸 */
const rowStyle = computed(() => ({
  width: toSize(props.width),
  // 文本行默认 14px 高，贴近正文行高
  height: toSize(props.height ?? (props.variant === 'text' ? 14 : undefined)),
  borderRadius:
    props.variant === 'circle' ? '50%' : props.variant === 'text' ? '6px' : 'var(--wb-radius-sm)',
}));

/** 文本多行时各行的宽度（最后一行短一些，更像真实段落） */
const rows = computed(() => {
  if (props.variant !== 'text' || props.lines <= 1) return [rowStyle.value];
  return Array.from({ length: props.lines }, (_, index) => ({
    ...rowStyle.value,
    width: index === props.lines - 1 ? '62%' : toSize(props.width),
  }));
});
</script>

<template>
  <div class="wb-skeleton" :class="{ 'wb-skeleton--animated': animated }" aria-hidden="true">
    <span v-for="(style, index) in rows" :key="index" class="wb-skeleton__item" :style="style" />
  </div>
</template>

<style scoped lang="less">
/* 骨架屏是「加载中」的视觉占位。它必须用中性色 ——
   用主题色会让人误以为那是真实内容的高亮，而不是占位。 */
.wb-skeleton {
  display: flex;
  flex-direction: column;
  gap: @space-2;
  width: 100%;
}

.wb-skeleton__item {
  position: relative;
  display: block;
  overflow: hidden;
  background: color-mix(in srgb, var(--wb-color-text-3) 16%, transparent);
}

/* 微光扫过：用 ::after 承载动画，避免改背景色导致的多层重绘 */
.wb-skeleton--animated .wb-skeleton__item::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    90deg,
    transparent,
    color-mix(in srgb, var(--wb-glass-hi) 70%, transparent),
    transparent
  );
  transform: translateX(-100%);
  animation: wb-skeleton-sweep 1.5s ease-in-out infinite;
}

@keyframes wb-skeleton-sweep {
  to {
    transform: translateX(100%);
  }
}

/* 尊重系统的「减少动效」偏好：持续的微光动画对前庭敏感人群不友好 */
@media (prefers-reduced-motion: reduce) {
  .wb-skeleton--animated .wb-skeleton__item::after {
    animation: none;
  }
}
</style>
