<script setup lang="ts">
import { computed } from 'vue';
import { WbTooltip } from '@workbench/ui';

/**
 * 每日柱状图。
 *
 * 纯展示组件：只接数据、不取数 —— 与 store 解耦后，它既能在看板用，
 * 也能在仪表盘或桌面端复用。
 *
 * ## 柱高按**最大值**而不是固定上限
 *
 * 固定上限（比如「3 小时 = 满格」）会让一个每天专注 1 小时的人
 * 永远只看到半截柱子，看不出自己的起伏。按最大值归一化的代价是
 * 「柱子的绝对高度会随数据变化」—— 因此这里把**数值标在柱子上方**，
 * 让人始终能读到真实小时数，而不是去猜柱高。
 */

const props = defineProps<{
  /** 柱子（按时间正序） */
  days: ReadonlyArray<{ dateKey: string; label: string; seconds: number; hours: number }>;
}>();

/** 归一化用的最大值（至少 1：全 0 时不能除出 NaN） */
const maxHours = computed(() => Math.max(1, ...props.days.map((day) => day.hours)));

/**
 * 柱子的高度百分比。
 *
 * 有数据的柱子至少留 4% 的高度：否则「专注了 1 分钟」与「0」在图上
 * 完全一样，而那两件事完全不同。
 *
 * @param hours 小时数
 * @returns 百分比
 */
function heightOf(hours: number): number {
  if (hours <= 0) return 0;

  return Math.max(4, Math.round((hours / maxHours.value) * 100));
}
</script>

<template>
  <div class="bars">
    <div v-for="day in days" :key="day.dateKey" class="bars__col">
      <!-- 数值标在柱子上方：柱高随数据变化，只靠高度读不出绝对值 -->
      <span class="bars__value">{{ day.hours > 0 ? day.hours : '' }}</span>

      <span class="bars__track">
        <WbTooltip
          :content="`${day.dateKey}：${day.hours} 小时`"
          style="
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            align-items: end;
            height: 100%;
            width: 100%;
            max-width: 44px;
          "
        >
          <i
            class="bars__fill"
            :class="{ 'is-peak': day.hours > 0 && day.hours === maxHours }"
            :style="{ height: `${heightOf(day.hours)}%` }"
          />
        </WbTooltip>
      </span>

      <span class="bars__label">{{ day.label }}</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.bars {
  display: flex;
  align-items: flex-end;
  gap: 14px;

  /* 填满卡片 body：本卡常被同行更高的卡（完成率）拉高，
     固定高度会让柱子悬在半空、下方留出大片空白；
     min-height 保底 —— 父级没有确定高度时不塌 */
  height: 100%;
  min-height: 196px;
  padding: 6px 4px 0;
}

.bars__col {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;

  min-width: 0;
  height: 100%;
}

.bars__value {
  font-size: 11px;
  font-weight: 700;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
  /* 固定高度：否则有数值与无数值的柱子顶部对不齐 */
  height: 14px;
}

.bars__track {
  position: relative;
  display: flex;
  align-items: flex-end;
  /* 柱子（max-width 44px）在列内居中，对准正下方的轴标签 */
  justify-content: center;

  width: 100%;
  flex: 1;
  /* 设计稿的柱子直接立在卡面上，没有轨道底色 */
  overflow: hidden;
}

.bars__fill {
  display: block;
  width: 100%;
  /* 柱宽上限 44px：卡面很宽时柱子不会粗成板子 */
  max-width: 44px;

  /* 上圆下方（设计稿 10/10/4/4），半透明让渐变柔和些 */
  border-radius: 10px 10px 4px 4px;
  background: var(--wb-gradient);
  opacity: 0.82;
  box-shadow: 0 4px 12px var(--wb-glow-soft);
  transition: height 0.25s ease;

  /* 峰值柱（区间内最大值）：不透明 + 更强的光晕（设计稿 .vbar.peak） */
  &.is-peak {
    opacity: 1;
    box-shadow: 0 6px 16px var(--wb-glow);
  }
}

.bars__label {
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;

  .truncate();
}
</style>
