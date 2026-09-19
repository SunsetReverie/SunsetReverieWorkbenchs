<script setup lang="ts">
import { computed } from 'vue';

/**
 * 完成率环形图。
 *
 * 用 `conic-gradient` 而不是 SVG 圆环：不需要算周长与 `stroke-dasharray`，
 * 也不会有「半径改了要同步改两处」的问题 —— 而这个图的全部信息
 * 就是「占比 + 一个数字」，用不着描边路径那一套。
 *
 * 已知取舍：设计稿的环是三色渐变描边，conic 单色是简化 ——
 * 沿弧线的渐变需要每套主题额外暴露「渐变分量」变量（现在只有
 * 整根 linear-gradient 的 --wb-gradient，拆不出三个色标），收益低。
 */

const props = defineProps<{
  /** 0~100 */
  percent: number;
  /** 环内的主文案 */
  label: string;
  /** 环内的补充说明 */
  caption?: string;
}>();

/** 夹到 0~100：越界的输入不该画出一个残缺的环 */
const safePercent = computed(() => Math.min(100, Math.max(0, Math.round(props.percent))));
</script>

<template>
  <div class="ring" :style="{ '--ring-percent': `${safePercent}%` }">
    <div class="ring__hole">
      <span class="ring__value">{{ label }}</span>
      <span v-if="caption" class="ring__caption">{{ caption }}</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.ring {
  position: relative;

  /* 设计稿 SVG 环的渲染直径 150px（r=42 + stroke 9，viewBox 100） */
  width: 150px;
  height: 150px;
  margin: 0 auto;
  border-radius: 50%;

  /*
   * 一道 conic-gradient 画出进度：前半段是主色、后半段是轨道色。
   * `--ring-percent` 由脚本写入 —— 环的占比与旁边的数字必须同源，
   * 否则会出现「写着 70% 但环画了 80%」。
   */
  background: conic-gradient(
    var(--wb-color-primary) 0 var(--ring-percent),
    color-mix(in srgb, var(--wb-color-text-3) 14%, transparent) var(--ring-percent) 100%
  );
}

.ring__hole {
  position: absolute;
  inset: 13px;

  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;

  border-radius: 50%;
  /* 用卡片底色挖出中间的洞：做不到「透明」是因为 conic-gradient 的圆心
     本来就是实心的，不盖住就会看到一块色斑 */
  background: var(--wb-color-surface-solid);
}

.ring__value {
  font-size: 24px;
  font-weight: 800;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.ring__caption {
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}
</style>
