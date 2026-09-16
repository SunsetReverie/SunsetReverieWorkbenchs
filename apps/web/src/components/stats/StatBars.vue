<script setup lang="ts">
import { computed } from 'vue';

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
        <i
          class="bars__fill"
          :style="{ height: `${heightOf(day.hours)}%` }"
          :title="`${day.dateKey}：${day.hours} 小时`"
        />
      </span>

      <span class="bars__label">{{ day.label }}</span>
    </div>
  </div>
</template>

<style scoped lang="less">
.bars {
  display: flex;
  align-items: flex-end;
  gap: 10px;

  height: 200px;
  padding-top: 6px;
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
  font-weight: 600;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
  /* 固定高度：否则有数值与无数值的柱子顶部对不齐 */
  height: 14px;
}

.bars__track {
  position: relative;
  display: flex;
  align-items: flex-end;

  width: 100%;
  flex: 1;
  border-radius: @radius-sm;
  overflow: hidden;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.bars__fill {
  display: block;
  width: 100%;

  border-radius: @radius-sm;
  background: var(--wb-gradient);
  transition: height 0.25s ease;
}

.bars__label {
  font-size: 10.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;

  .truncate();
}
</style>
