<script setup lang="ts">
import { WbTooltip } from '@workbench/ui';

/**
 * 专注热力图。
 *
 * ## 两个必须做对的地方
 *
 * **1. 数据顺序是「列优先」。** 后端返回的格子按
 * 「每 7 个一周、周一在第一格」排列，因此这里用
 * `grid-auto-flow: column` + `grid-template-rows: repeat(7, …)`
 * 直接铺出来即可 —— 不需要在模板里做二维转置
 * （转置逻辑写在模板里，下次改周起点时就会漏掉一处）。
 *
 * **2. 未来的格子不能画成「没专注」。** 它们与「那天专注了 0 分钟」
 * 在颜色上无法区分，但含义完全不同 —— 把还没到的日子渲染成浅色
 * 会让人以为自己最近在偷懒。因此未来格子画成**透明/虚线**，
 * 与「0 分钟」的实心底色明确区分。
 */

defineProps<{
  /** 格子（列优先顺序） */
  cells: ReadonlyArray<{ date: string; level: number; seconds: number; future: boolean }>;
  /** 周数（列数） */
  weeks: number;
}>();
</script>

<template>
  <div class="heat" :style="{ '--heat-weeks': weeks }">
    <div class="heat__grid">
      <WbTooltip
        v-for="cell in cells"
        :key="cell.date"
        :content="
          cell.future
            ? `${cell.date}（还没到）`
            : `${cell.date}：${Math.round(cell.seconds / 60)} 分钟`
        "
        style="display: grid; grid-template-columns: minmax(0, 1fr)"
      >
        <span
          class="heat__cell"
          :class="[`is-level-${cell.level}`, { 'is-future': cell.future }]"
        />
      </WbTooltip>
    </div>

    <div class="heat__legend">
      <span>少</span>
      <span
        v-for="level in [0, 1, 2, 3, 4]"
        :key="level"
        class="heat__cell"
        :class="`is-level-${level}`"
      />
      <span>多</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.heat {
  display: flex;
  flex-direction: column;
  gap: @space-3;
  align-items: flex-start;
}

.heat__grid {
  display: grid;
  /* 每列 7 格、按列填充 —— 与后端返回的顺序一致 */
  grid-template-rows: repeat(7, 1fr);
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 4px;

  /* 铺满卡片宽度：固定上限（14 周 × 18px = 252px）会让 span-6 的卡
     右侧空出一大块，看起来像图没加载完 */
  width: 100%;
}

.heat__cell {
  display: block;
  aspect-ratio: 1;
  /* 圆角随格子尺寸缩放：固定 3.5px 在铺满后的大格子上会显得太方 */
  border-radius: 20%;

  /*
   * 等级用主色的不同浓度表达，而不是写死五个颜色 ——
   * 换主题（或换强调色）时整张热力图会自动跟着变，
   * 而写死的调色板在新主题下往往有一两格看不清。
   */
  &.is-level-0 {
    background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
  }
  &.is-level-1 {
    background: color-mix(in srgb, var(--wb-color-primary) 25%, transparent);
  }
  &.is-level-2 {
    background: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
  }
  &.is-level-3 {
    background: color-mix(in srgb, var(--wb-color-primary) 70%, transparent);
  }
  &.is-level-4 {
    background: var(--wb-color-primary);
    /* 满格格子的辉光（设计稿 .h4） */
    box-shadow: 0 0 6px var(--wb-glow-soft);
  }

  /* 还没到的日子：与「0 分钟」明确区分（见组件说明） */
  &.is-future {
    background: transparent;
    border: 1px dashed color-mix(in srgb, var(--wb-color-text-3) 18%, transparent);
  }
}

.heat__legend {
  display: flex;
  align-items: center;
  gap: 4px;

  /* 与格子区域同宽、内部靠右：图例贴着热力图右缘（设计稿画法） */
  width: 100%;
  justify-content: flex-end;

  font-size: 11.5px;
  color: var(--wb-color-text-2);

  .heat__cell {
    /* 图例格子固定小尺寸，圆角也用回固定值 */
    width: 9px;
    aspect-ratio: 1;
    border-radius: 3.5px;
  }
}
</style>
