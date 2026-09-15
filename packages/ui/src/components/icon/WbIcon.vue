<script setup lang="ts">
import { computed } from 'vue';
import { ICONS, type IconName } from '../../icons/icons';

defineOptions({ name: 'WbIcon' });

interface Props {
  /** 图标名（见 icons.ts 的 ICONS 注册表） */
  name: IconName;
  /** 尺寸（px），默认 18 —— 与设计稿顶栏图标一致 */
  size?: number | string;
  /** 描边粗细，默认 2 */
  strokeWidth?: number | string;
  /** 垂直对齐微调，用于和内联文本对齐 */
  baseline?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  size: 18,
  strokeWidth: 2,
  baseline: false,
});

/** 当前图标的内部 SVG 标记；未登记的图标返回空串而不是抛错，避免整页白屏 */
const inner = computed(() => ICONS[props.name] ?? '');

/** 尺寸值：数字补 px，字符串原样透传（允许传 rem / em） */
const sizeValue = computed(() => (typeof props.size === 'number' ? `${props.size}px` : props.size));
</script>

<template>
  <!--
    内容来自 icons.ts 的静态常量（无任何用户输入），因此 v-html 是安全的。
    这也是本组件库中唯一允许使用 v-html 的位置。
  -->
  <!-- eslint-disable vue/no-v-html -->
  <svg
    class="wb-icon"
    :class="{ 'wb-icon--baseline': baseline }"
    :width="sizeValue"
    :height="sizeValue"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    v-html="inner"
  />
  <!-- eslint-enable vue/no-v-html -->
</template>

<style scoped lang="less">
.wb-icon {
  flex: none;
}

/* 与文本基线对齐：仅用于图标紧贴文字的场景（如 Kbd 前的快捷键提示） */
.wb-icon--baseline {
  vertical-align: -0.15em;
}
</style>
