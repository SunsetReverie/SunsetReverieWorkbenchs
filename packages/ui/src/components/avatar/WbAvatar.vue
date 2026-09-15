<script setup lang="ts">
import { computed } from 'vue';

defineOptions({ name: 'WbAvatar' });

interface Props {
  /** 展示文字（设计稿为单字母占位） */
  text?: string;
  /** 尺寸：数字为 px，或使用预设 sm/md/lg */
  size?: number | 'sm' | 'md' | 'lg';
  /** 图片地址；提供时优先于文字 */
  src?: string;
  /** 无障碍标签 */
  label?: string;
}

const props = withDefaults(defineProps<Props>(), {
  text: '',
  size: 'md',
  label: '',
});

const SIZE_MAP = { sm: 28, md: 36, lg: 44 } as const;

/** 计算出的像素尺寸 */
const px = computed(() => (typeof props.size === 'number' ? props.size : SIZE_MAP[props.size]));

/** 字号随尺寸等比缩放（36px 时约 13px，与设计稿一致） */
const fontSize = computed(() => Math.max(11, Math.round(px.value * 0.36)));

/** 展示文字：只取首字符的大写形式 */
const displayText = computed(() => props.text.slice(0, 1).toUpperCase());
</script>

<template>
  <span
    class="wb-avatar"
    :style="{ width: `${px}px`, height: `${px}px`, fontSize: `${fontSize}px` }"
    :aria-label="label || text || undefined"
    :role="label ? 'img' : undefined"
  >
    <img v-if="src" class="wb-avatar__img" :src="src" :alt="label || text" />
    <template v-else>{{ displayText }}</template>
  </span>
</template>

<style scoped lang="less">
/* 设计稿 .avatar：圆形 + 品牌渐变底 + 白色文字 + 光晕 */
.wb-avatar {
  display: grid;
  place-items: center;
  flex: none;

  border-radius: 50%;
  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  font-weight: 700;
  line-height: 1;
  overflow: hidden;

  box-shadow:
    0 4px 12px var(--wb-glow),
    inset 0 1px 0 rgb(255 255 255 / 40%);
  user-select: none;
}

.wb-avatar__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
