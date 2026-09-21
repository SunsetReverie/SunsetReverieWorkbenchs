<script setup lang="ts">
import { computed } from 'vue';

/**
 * 品牌 Logo：AI 对话图形（对话气泡 + 终端提示符 >| + 星光）。
 * 图形取自设计提供的 `AI助手@2x.svg`（viewBox 原样保留，路径未做任何改动）。
 *
 * 颜色按使用场景分三档 —— 这就是「按需求换色」的入口：
 * - brand   ：跟随当前配色（accent）的三段渐变。九套配色、深浅主题都自动适配，
 *             因为渐变 stop 走的是 `--wb-color-primary*` 主题令牌。
 * - mono    ：currentColor，跟随上下文文字色（正文、列表、页头）。
 * - on-brand：纯白，用于本身就是渐变底的容器（如侧栏品牌块）。
 */
const props = withDefaults(
  defineProps<{
    /** 尺寸（px），默认 22 */
    size?: number | string;
    /** 配色档位 */
    tone?: 'brand' | 'mono' | 'on-brand';
  }>(),
  { size: 22, tone: 'brand' },
);

const sizeValue = computed(() => (typeof props.size === 'number' ? `${props.size}px` : props.size));
</script>

<template>
  <svg
    class="app-logo"
    :class="`app-logo--${tone}`"
    :width="sizeValue"
    :height="sizeValue"
    viewBox="0 0 1024 1024"
    role="img"
    aria-label="Workbench"
  >
    <defs>
      <!--
        stop 颜色不写死：走主题令牌 → 切配色时渐变就地重算。
        id 固定在组件内是安全的：多实例渐变内容一致，重复 id 命中的
        也是同一条渐变定义。
      -->
      <linearGradient id="wb-app-logo-gradient" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" class="app-logo__stop--start" />
        <stop offset="0.55" class="app-logo__stop--mid" />
        <stop offset="1" class="app-logo__stop--end" />
      </linearGradient>
    </defs>
    <path
      d="M576 192v64H352A160 160 0 0 0 192 416v192A160 160 0 0 0 352 768h320A160 160 0 0 0 832 608v-192h64v192a224 224 0 0 1-224 224h-320A224 224 0 0 1 128 608v-192A224 224 0 0 1 352 192H576z m73.344 217.344l45.312 45.312-3.52 3.456-39.168 39.168-12.608 12.608L637.248 512l57.408 57.344-45.312 45.312-80-80a32 32 0 0 1 0-45.312l17.28-17.28 20.096-20.032 21.12-21.184 3.84-3.712 14.208-14.272 3.456-3.52zM432 416v192H352v-192h80z m351.488-292.032c8.128 31.168 21.824 56.192 41.088 75.52 19.2 19.2 44.288 32.896 75.52 41.024 15.872 4.16 15.872 26.816 0 30.976-31.232 8.128-56.32 21.824-75.52 41.088-19.2 19.2-32.96 44.288-41.088 75.52-4.16 15.872-26.816 15.872-30.976 0-8.128-31.232-21.824-56.32-41.088-75.52-19.2 19.2-44.288-32.96-75.52-41.088-15.872-4.16-15.872-26.816 0-30.976 31.232-8.128 56.32-21.824 75.52-41.088 19.2-19.2 32.96-44.288 41.088-75.52 4.16-15.872 26.816-15.872 30.976 0z"
    />
  </svg>
</template>

<style scoped lang="less">
.app-logo {
  display: block;
  flex: none;
}

.app-logo--brand path {
  fill: url(#wb-app-logo-gradient);
}

.app-logo--mono path {
  fill: currentColor;
}

.app-logo--on-brand path {
  fill: var(--wb-color-on-primary);
}

/* 渐变三段：与 --wb-gradient（accent 三色）同源，保证与渐变底元素同色系 */
.app-logo__stop--start {
  stop-color: var(--wb-color-primary);
}

.app-logo__stop--mid {
  stop-color: var(--wb-color-primary-2);
}

.app-logo__stop--end {
  stop-color: var(--wb-color-primary-3);
}
</style>
