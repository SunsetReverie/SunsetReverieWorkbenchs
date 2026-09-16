<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  API_PREFIX,
  type StatsFocusDaily,
  type StatsFocusHeatmap,
  type StatsOverview,
  type StatsOverviewRange,
  type StatsTimeDistribution,
  type StatsTodoCompletion,
} from '@workbench/shared';
import { WbCard, WbEmpty, WbIcon, toast } from '@workbench/ui';
import StatBars from '../components/stats/StatBars.vue';
import StatHeatmap from '../components/stats/StatHeatmap.vue';
import StatRing from '../components/stats/StatRing.vue';
import { api } from '../api/client';

/**
 * 数据看板。
 *
 * ## 区间是**滚动窗口**，不是自然周/月
 *
 * 设计稿的标签是「本周 / 本月 / 本年」，这里实现成「近 7 / 30 天 / 近一年」
 * 并如实标注。原因是自然周在**周一**只有一天数据，而对比期是完整的上周 ——
 * 每周一打开看板，四张卡片全是深绿的大跌幅，而用户其实什么也没做错。
 * 服务端的说明里记着同一条理由。
 *
 * ## 每个图表的窗口各自说明
 *
 * 四张卡片与完成率、时间分布跟随区间切换；而柱状图与热力图有各自的
 * 固定窗口（它们在标题里写明「最近 N 天 / 周」）。**不说明的话**，
 * 用户切到「近一年」会以为柱状图没生效 —— 而它其实一直是 7 天。
 */

const range = ref<StatsOverviewRange>('week');

const overview = ref<StatsOverview | null>(null);
const daily = ref<StatsFocusDaily | null>(null);
const completion = ref<StatsTodoCompletion | null>(null);
const distribution = ref<StatsTimeDistribution | null>(null);
const heatmap = ref<StatsFocusHeatmap | null>(null);

const loading = ref(true);

/**
 * 柱状图跟随区间的天数。
 *
 * 一年有 365 根柱子，画出来是一排细线（而且接口上限是 90 天）——
 * 因此年视图固定用 90 天，并在标题里写明，不假装它是全年。
 */
const BAR_DAYS: Record<StatsOverviewRange, number> = { week: 7, month: 30, year: 90 };

/** 热力图窗口：固定 14 周（习惯回顾，不随区间切换） */
const HEATMAP_WEEKS = 14;

/** 柱状图标题 */
const barTitle = computed(() => {
  const days = BAR_DAYS[range.value];
  return range.value === 'year' ? `最近 ${days} 天（上限）` : `最近 ${days} 天`;
});

/** 分布里最大的占比（画进度条用，至少 1 避免除 0） */
const maxSlicePercent = computed(() =>
  Math.max(1, ...(distribution.value?.slices ?? []).map((slice) => slice.percent)),
);

/**
 * 拉取全部看板数据。
 *
 * 用 `Promise.all` 一次发完而不是串行：五个请求互相独立，
 * 串行会让首屏等上五轮往返。
 */
async function load(): Promise<void> {
  loading.value = true;

  try {
    const [overviewData, dailyData, completionData, distributionData, heatmapData] =
      await Promise.all([
        api.get<StatsOverview>('/stats/overview', { range: range.value }),
        api.get<StatsFocusDaily>('/stats/focus-daily', { days: BAR_DAYS[range.value] }),
        api.get<StatsTodoCompletion>('/stats/todo-completion', { range: range.value }),
        api.get<StatsTimeDistribution>('/stats/time-distribution', { range: range.value }),
        api.get<StatsFocusHeatmap>('/stats/focus-heatmap', { weeks: HEATMAP_WEEKS }),
      ]);

    overview.value = overviewData;
    daily.value = dailyData;
    completion.value = completionData;
    distribution.value = distributionData;
    heatmap.value = heatmapData;
  } catch {
    toast.error('统计数据加载失败');
  } finally {
    loading.value = false;
  }
}

/** 切换区间时重新拉取 */
watch(range, () => void load());

onMounted(() => void load());

/** 区间选项 */
const RANGES: Array<{ key: StatsOverviewRange; label: string }> = [
  { key: 'week', label: '近 7 天' },
  { key: 'month', label: '近 30 天' },
  { key: 'year', label: '近一年' },
];

/** 导出链接（带 cookie 直接下载，与文件模块的做法一致） */
const exportHref = computed(() => `${API_PREFIX}/stats/export.csv?range=${range.value}`);
</script>

<template>
  <div class="stats-view">
    <header class="page-head">
      <div>
        <h1 class="page-title">数据看板</h1>
        <p class="page-sub">习惯与效率的量化回顾 · 本地统计生成</p>
      </div>

      <!-- 直接用 <a> 而不是 fetch + Blob：cookie 会跟着导航发出去，
           而 Blob 方案还得自己处理文件名与释放 URL -->
      <a class="export" :href="exportHref" download>
        <WbIcon name="download" :size="14" />
        导出 CSV
      </a>
    </header>

    <div class="seg">
      <button
        v-for="item in RANGES"
        :key="item.key"
        class="seg__item"
        type="button"
        :class="{ 'is-active': range === item.key }"
        @click="range = item.key"
      >
        {{ item.label }}
      </button>
    </div>

    <p v-if="overview" class="range-note">{{ overview.rangeLabel }}</p>

    <!-- 四张统计卡 -->
    <div v-if="overview" class="cards">
      <div v-for="card in overview.cards" :key="card.key" class="stat wb-glass">
        <div class="stat__head">
          <span class="stat__value">{{ card.value }}</span>
          <!--
            没有基线时不显示角标（而不是显示「—」）：
            它是「上期为 0、百分比无意义」，与「持平」不是一回事
          -->
          <span v-if="card.deltaText" class="stat__delta" :class="`is-${card.direction}`">
            {{ card.deltaText }}
          </span>
        </div>
        <span class="stat__label">{{ card.label }}</span>
      </div>
    </div>

    <div v-else-if="loading" class="stats-view__loading">正在统计…</div>

    <div class="grid">
      <!-- 每日专注 -->
      <WbCard class="span-8">
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-head__title">每日专注时长</div>
              <div class="card-head__sub">{{ barTitle }} · 单位：小时</div>
            </div>
            <a class="card-head__more" :href="exportHref" download>导出 CSV →</a>
          </div>
        </template>

        <StatBars v-if="daily" :days="daily.days" />
        <WbEmpty v-else title="暂无数据" description="完成一次专注后这里就会有柱子。" />
      </WbCard>

      <!-- 完成率 -->
      <WbCard class="span-4">
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-head__title">待办完成率</div>
              <div class="card-head__sub">按区间内新建的任务计算</div>
            </div>
          </div>
        </template>

        <template v-if="completion">
          <StatRing
            :percent="completion.percent"
            :label="`${completion.percent}%`"
            :caption="`${completion.done} / ${completion.total}`"
          />

          <ul class="detail">
            <li>
              <span>准时完成</span>
              <strong>{{ completion.onTime }}</strong>
            </li>
            <li>
              <span>已逾期</span>
              <strong class="is-warn">{{ completion.overdue }}</strong>
            </li>
            <li>
              <span>进行中</span>
              <strong>{{ completion.doing }}</strong>
            </li>
          </ul>

          <!--
            这两组数字的时间口径不同，必须说明：
            「完成」是区间内的成绩，而「逾期/进行中」是**此刻**的存量。
            不解释的话，total 与 doing 看起来会像对不上。
          -->
          <p class="detail__note">逾期与进行中是当前存量，不受区间限制。</p>
        </template>

        <WbEmpty v-else title="暂无数据" />
      </WbCard>

      <!-- 时间分布 -->
      <WbCard class="span-6">
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-head__title">时间分布</div>
              <div class="card-head__sub">
                按标签分类 · 合计
                {{ Math.round((distribution?.totalSeconds ?? 0) / 360) / 10 }}h
              </div>
            </div>
          </div>
        </template>

        <ul v-if="distribution?.slices.length" class="dist">
          <li v-for="slice in distribution.slices" :key="slice.key" class="dist__row">
            <span
              class="dist__dot"
              :style="{ background: slice.color ?? 'var(--wb-color-primary)' }"
            />
            <span class="dist__label">{{ slice.label }}</span>
            <span class="dist__bar">
              <i :style="{ width: `${(slice.percent / maxSlicePercent) * 100}%` }" />
            </span>
            <span class="dist__percent">{{ slice.percent }}%</span>
          </li>
        </ul>

        <WbEmpty v-else title="暂无专注记录" description="关联到待办的专注会按标签归到这里。" />
      </WbCard>

      <!-- 热力图 -->
      <WbCard class="span-6">
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-head__title">专注热力图</div>
              <div class="card-head__sub">最近 {{ HEATMAP_WEEKS }} 周 · 越亮越专注</div>
            </div>
          </div>
        </template>

        <StatHeatmap v-if="heatmap" :cells="heatmap.cells" :weeks="heatmap.weeks" />
        <WbEmpty v-else title="暂无数据" />
      </WbCard>
    </div>
  </div>
</template>

<style scoped lang="less">
.stats-view {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.export {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  padding: 7px 14px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));

  .focus-ring();

  &:hover {
    border-color: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
  }
}

.seg {
  display: inline-flex;
  gap: 4px;
  align-self: flex-start;

  padding: 4px;
  border-radius: @radius-pill;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
}

.seg__item {
  padding: 5px 15px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  .focus-ring();

  &.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
  }
}

.range-note {
  margin-top: -6px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(168px, 1fr));
  gap: @space-3;
}

.stat {
  padding: 14px 16px;
  border-radius: @radius-lg;
}

.stat__head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.stat__value {
  font-size: 25px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.stat__delta {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;

  &.is-up {
    color: var(--wb-color-success, var(--wb-color-primary));
  }
  &.is-down {
    color: var(--wb-color-warning);
  }
  &.is-flat {
    color: var(--wb-color-text-3);
  }
}

.stat__label {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

/* 12 列栅格：与设计稿一致（8+4 / 6+6）。
   窄屏靠 auto-fit 塌成一列，不依赖断点桶 */
.grid {
  display: grid;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: var(--wb-content-gap);
}

.span-8,
.span-4,
.span-6 {
  grid-column: span 12;
}

/* 用项目的断点 mixin（lg = 1024），而不是写死媒体查询：
   断点值散落在各处时，改一处不会同步到另一处 */
.bp-lg({
  .span-8 {
    grid-column: span 8;
  }
  .span-4 {
    grid-column: span 4;
  }
  .span-6 {
    grid-column: span 6;
  }
});

.card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-3;
}

.card-head__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.card-head__sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.card-head__more {
  flex: none;
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

.detail {
  margin-top: @space-3;

  li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;

    padding: 6px 0;

    & + li {
      border-top: 1px solid var(--wb-glass-border-soft);
    }

    span {
      font-size: 12px;
      color: var(--wb-color-text-3);
    }

    strong {
      font-size: 13px;
      color: var(--wb-color-text-1);
      font-variant-numeric: tabular-nums;

      &.is-warn {
        color: var(--wb-color-warning);
      }
    }
  }
}

.detail__note {
  margin-top: 9px;
  font-size: 11px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
}

.dist {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dist__row {
  display: flex;
  align-items: center;
  gap: @space-2;
}

.dist__dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.dist__label {
  flex: none;
  width: 88px;

  font-size: 12px;
  color: var(--wb-color-text-2);

  .truncate();
}

.dist__bar {
  flex: 1;
  height: 7px;
  border-radius: @radius-pill;
  overflow: hidden;

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  i {
    display: block;
    height: 100%;
    border-radius: @radius-pill;
    background: var(--wb-gradient);
    transition: width 0.25s ease;
  }
}

.dist__percent {
  flex: none;
  width: 36px;
  text-align: right;

  font-size: 11.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.stats-view__loading {
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}
</style>
