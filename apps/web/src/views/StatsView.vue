<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  type StatsFocusDaily,
  type StatsFocusHeatmap,
  type StatsOverview,
  type StatsOverviewRange,
  type StatsTimeDistribution,
  type StatsTodoCompletion,
} from '@workbench/shared';
import { WbCard, WbEmpty, toast } from '@workbench/ui';
import StatBars from '../components/stats/StatBars.vue';
import StatHeatmap from '../components/stats/StatHeatmap.vue';
import StatRing from '../components/stats/StatRing.vue';
import { api, apiUrl } from '../api/client';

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
 * 窗口（近 7 / 30 天滚动、年档年初至今、热力图固定 14 周，都写在
 * 各自的标题里）。**不说明的话**，用户切到「近一年」会以为柱状图没生效。
 */

const range = ref<StatsOverviewRange>('week');

const overview = ref<StatsOverview | null>(null);
const daily = ref<StatsFocusDaily | null>(null);
const completion = ref<StatsTodoCompletion | null>(null);
const distribution = ref<StatsTimeDistribution | null>(null);
const heatmap = ref<StatsFocusHeatmap | null>(null);

const loading = ref(true);

/**
 * 柱状图滚动窗口的天数（近 7 天 / 近 30 天）。
 *
 * 「近一年」不走固定窗口，而是**年初至今**（见 `barWindowDays`）——
 * 今年过了几个月就画几根月柱，不往前跨年。
 */
const BAR_DAYS = { week: 7, month: 30 } as const;

/**
 * 柱状图的请求窗口（天）。
 *
 * 近 7 天 / 近 30 天按滚动窗口；年档取**年初至今**：跨两年的月轴
 * 要靠年份标注才能读，而且「今年的专注」才是年档想回答的问题。
 *
 * @returns 请求的天数（至少 1，防止元旦当天除出 0）
 */
function barWindowDays(): number {
  if (range.value !== 'year') return BAR_DAYS[range.value];

  const now = new Date();
  const yearStart = new Date(now.getFullYear(), 0, 1).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - yearStart) / 86400000) + 1;
}

/**
 * 柱状图各档的聚合粒度。
 *
 * 30 根柱子已经互相叠字、365 根会糊成一排 —— 因此近 30 天按**自然周**、
 * 近一年按**自然月**聚合成桶；近 7 天本来就只有 7 根，保持按日。
 */
const BAR_GRAIN: Record<StatsOverviewRange, 'day' | 'week' | 'month'> = {
  week: 'day',
  month: 'week',
  year: 'month',
};

/** 热力图窗口：固定 14 周（习惯回顾，不随区间切换） */
const HEATMAP_WEEKS = 14;

/**
 * 柱状图标题（聚合粒度写在标题里，否则桶状的柱子看起来像数据错了）。
 *
 * 用映射表而不是 switch：switch 的穷尽性 eslint 认不出来
 * （`vue/return-in-computed-property` 会报「可能没有返回值」），
 * 而 Record 少写一个键 TS 直接报错 —— 约束更强、写法也更短。
 */
const BAR_TITLE: Record<StatsOverviewRange, string> = {
  week: '最近 7 天',
  month: '近 30 天 · 按周聚合',
  year: '今年 · 按月聚合',
};

const barTitle = computed(() => BAR_TITLE[range.value]);

/** 星期轴标签（近 7 天按日展示时用「周几」—— 回顾一周习惯，日期不如星期直观） */
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

/**
 * 日期键 → 星期短标签。
 *
 * @param dateKey 本地日期键（`YYYY-MM-DD`）
 * @returns 如「周三」
 */
function weekdayLabelOf(dateKey: string): string {
  // getDay() 恒在 0~6，查表必然命中；?? 只为满足 noUncheckedIndexedAccess
  return WEEKDAY_LABELS[new Date(`${dateKey}T00:00:00`).getDay()] ?? '';
}

/**
 * 求日期键所在自然周的周一（周桶的 id）。
 *
 * @param dateKey 本地日期键（`YYYY-MM-DD`）
 * @returns 所在周一的日期键
 */
function mondayOf(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00`);
  // getDay() 周日为 0，+6 对 7 取模换成周一为 0
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));

  const pad = (value: number): string => String(value).padStart(2, '0');
  // 不能用 toISOString()：它按 UTC 输出，西半球时区会偏一天
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * 柱状图数据：按区间粒度聚合后的桶。
 *
 * 桶边界用自然周（周一）/ 自然月，读起来才对得上日历；首尾桶不满
 * 整周/整月时，tooltip（dateKey）里给出真实的起止日期。月桶的年份
 * 只在变化处标注（2026年1月、2月 …）—— 每个月都带年份时，
 * 长标签会互相叠字。
 */
const barDays = computed<StatsFocusDaily['days']>(() => {
  const points = daily.value?.days ?? [];
  const grain = BAR_GRAIN[range.value];

  // 近 7 天按日展示，但轴标签用「周几」而不是日期（tooltip 仍是完整日期）
  if (grain === 'day') {
    return points.map((point) => ({ ...point, label: weekdayLabelOf(point.dateKey) }));
  }

  const buckets = new Map<string, { firstKey: string; lastKey: string; seconds: number }>();

  for (const point of points) {
    const id = grain === 'week' ? mondayOf(point.dateKey) : point.dateKey.slice(0, 7);
    const bucket = buckets.get(id);

    if (bucket) {
      bucket.lastKey = point.dateKey;
      bucket.seconds += point.seconds;
    } else {
      buckets.set(id, { firstKey: point.dateKey, lastKey: point.dateKey, seconds: point.seconds });
    }
  }

  let labelYear = '';

  return [...buckets.values()].map((bucket) => {
    const hours = Math.round((bucket.seconds / 3600) * 10) / 10;

    if (grain === 'month') {
      const year = bucket.firstKey.slice(0, 4);
      const month = Number(bucket.firstKey.slice(5, 7));
      // 年份只在变化处标注，跨年后的月份顺着上一个标签递推
      const label = year === labelYear ? `${month}月` : `${year}年${month}月`;
      labelYear = year;

      return {
        dateKey: `${bucket.firstKey} ~ ${bucket.lastKey}`,
        label,
        seconds: bucket.seconds,
        hours,
      };
    }

    // 周桶标签：同年「08-25~31」，跨年「12-29~01-04」
    const sameYear = bucket.firstKey.slice(0, 4) === bucket.lastKey.slice(0, 4);
    const to = sameYear ? bucket.lastKey.slice(8) : bucket.lastKey.slice(5);
    return {
      dateKey: `${bucket.firstKey} ~ ${bucket.lastKey}`,
      label: `${bucket.firstKey.slice(5)}~${to}`,
      seconds: bucket.seconds,
      hours,
    };
  });
});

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
        api.get<StatsFocusDaily>('/stats/focus-daily', { days: barWindowDays() }),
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

/** 导出链接（带 cookie 直接下载，与文件模块的做法一致；地址经 apiUrl 解析） */
const exportHref = computed(() => apiUrl(`/stats/export.csv?range=${range.value}`));
</script>

<template>
  <div class="stats-view">
    <header class="page-head">
      <div>
        <h1 class="page-title">数据看板</h1>
        <p class="page-sub">习惯与效率的量化回顾 · 本地统计生成</p>
      </div>

      <!-- 区间切换在页头右侧（设计稿同款位置）；
           导出 CSV 的入口在「每日专注时长」卡头，与设计稿一致。
           区间口径说明跟在 seg 下方右对齐 —— 它是筛选的补充，独立放左边会像正文 -->
      <div class="head-side">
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
      </div>
    </header>

    <!-- 四张统计卡 -->
    <div v-if="overview" class="cards">
      <div v-for="card in overview.cards" :key="card.key" class="stat wb-glass">
        <div class="stat__head">
          <span class="stat__value">{{ card.value }}</span>
          <!--
            上期为 0 且本期也为 0 时不显示角标（而不是显示「—」）：
            没东西可比，与「持平」不是一回事；
            本期有值则会显示「▲ 新增」—— 从无到有是最值得标注的增长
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
      <WbCard class="span-8 focus-card">
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-head__title">每日专注时长</div>
              <div class="card-head__sub">{{ barTitle }} · 单位：小时</div>
            </div>
            <!-- 直接用 <a> 而不是 fetch + Blob：cookie 会跟着导航发出去，
                 而 Blob 方案还得自己处理文件名与释放 URL -->
            <a class="card-head__more" :href="exportHref" download>导出 CSV →</a>
          </div>
        </template>

        <StatBars v-if="daily" :days="barDays" />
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
              <!-- 设计稿用危险红（不是警告黄）：逾期是需要处理的负面状态 -->
              <strong class="is-danger">{{ completion.overdue }}</strong>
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
            <span class="dist__label">{{ slice.label }}</span>
            <span class="dist__bar">
              <!-- 条长 = 占比本身（设计稿画法）：按最大值归一化会让 42% 看起来像占满 -->
              <i :style="{ width: `${slice.percent}%` }" />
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
  align-items: center;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
}

.page-title {
  font-size: @font-h1;
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 13px;
  color: var(--wb-color-text-3);
}

/* 分段控件：玻璃胶囊容器 + 渐变激活块（设计稿 .seg） */
.seg {
  display: inline-flex;
  gap: 4px;

  padding: 4px;
  border-radius: 13px;
  border: 1px solid var(--wb-glass-border-soft);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

.seg__item {
  height: 30px;
  padding: 0 14px;
  border-radius: 10px;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;
  transition: all 0.2s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }

  &.is-active {
    font-weight: 600;
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
    box-shadow: 0 3px 10px var(--wb-glow);
  }
}

/* 页头右侧：seg 与区间口径说明垂直成组、靠右 */
.head-side {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.range-note {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/* 设计稿：宽屏 4 列、窄屏 2 列，间距用内容栅格 --content-gap */
.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--wb-content-gap);
}

.bp-lg({
  .cards {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
});

.stat {
  padding: 18px 20px;
  border-radius: @radius-lg;
}

/* 数值在左、涨跌徽章推到最右（设计稿 head-row：flex-start + margin-left auto） */
.stat__head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.stat__value {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

/* 涨跌是胶囊徽章（设计稿 .delta）：淡彩底 + 彩字，纯文字会显得像漏了样式 */
.stat__delta {
  margin-left: auto;

  padding: 2px 8px;
  border-radius: @radius-pill;

  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;

  &.is-up {
    color: var(--wb-color-success);
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  &.is-down {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, currentColor 14%, transparent);
  }
  &.is-flat {
    color: var(--wb-color-text-3);
    background: color-mix(in srgb, currentColor 14%, transparent);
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

/* 柱状图卡：与同行的完成率卡等高（grid 拉伸），body 要撑满剩余高度，
   否则图悬在半空、卡片下方留出大片空白 */
.focus-card {
  display: flex;
  flex-direction: column;

  :deep(.wb-card__body) {
    display: flex;
    flex: 1;
    flex-direction: column;
  }
}

/* 同仪表盘 .card-head：flex: 1 撑满 WbCard header（否则 space-between 不生效，
   「导出 CSV」会贴着标题），align-items center 对齐设计稿 */
.card-head {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
}

.card-head__title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.2px;
  color: var(--wb-color-text-1);
}

.card-head__sub {
  margin-top: 2px;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.card-head__more {
  flex: none;
  font-size: 12px;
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

      &.is-danger {
        color: var(--wb-color-danger);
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

/* 设计稿 .hbar-row：名称 64px / 轨道 1fr / 数值 46px 的三列网格 */
.dist {
  display: flex;
  flex-direction: column;
}

.dist__row {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr) 46px;
  gap: 12px;
  align-items: center;

  padding: 8px 0;
}

.dist__label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);

  .truncate();
}

.dist__bar {
  height: 9px;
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
  text-align: right;

  font-size: 12px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  font-variant-numeric: tabular-nums;
}

.stats-view__loading {
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}
</style>
