<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue';
import {
  WbButton,
  WbCalendar,
  WbCard,
  WbDatePicker,
  WbEmpty,
  WbIcon,
  WbLoading,
  WbPill,
  WbTag,
  toast,
} from '@workbench/ui';
import {
  getAlmanacDay,
  getMonthMarks,
  loadTyme,
  parseDateKey,
  toDateKey,
  type AlmanacDay,
  type AlmanacMark,
} from '../lib/almanac';

type TymeModule = Awaited<ReturnType<typeof loadTyme>>;
type HourFilter = 'all' | 'good' | 'bad';

const todayKey = toDateKey(new Date());
const selectedDate = ref(todayKey);
const todayParts = parseDateKey(todayKey) ?? { year: 1970, month: 1, day: 1 };
const viewMonth = ref({ year: todayParts.year, month: todayParts.month });

const selectedParts = computed(() => parseDateKey(selectedDate.value) ?? todayParts);
const selectedDateObject = computed(
  () => new Date(selectedParts.value.year, selectedParts.value.month - 1, selectedParts.value.day),
);
const datePickerValue = ref<number | null>(selectedDateObject.value.getTime());

const tyme = shallowRef<TymeModule | null>(null);
const detail = shallowRef<AlmanacDay | null>(null);
const marks = shallowRef<AlmanacMark[]>([]);
const loading = ref(true);
const loadError = ref('');
const hourFilter = ref<HourFilter>('all');

const HOUR_FILTERS = [
  { value: 'all', label: '全部时辰' },
  { value: 'good', label: '黄道吉时' },
  { value: 'bad', label: '黑道时辰' },
] as const;

const hourFilterValue = computed({
  get: () => hourFilter.value as string,
  set: (value: string) => {
    hourFilter.value = value as HourFilter;
  },
});

const calendarEvents = computed(() =>
  marks.value.map((mark) => ({ date: mark.date, label: mark.lunar, color: mark.color })),
);

const markByDate = computed(() => new Map(marks.value.map((mark) => [mark.date, mark])));

function markFor(dateKey: string): AlmanacMark | undefined {
  return markByDate.value.get(dateKey);
}

const visibleHours = computed(() => {
  const hours = detail.value?.hours ?? [];
  if (hourFilter.value === 'good') return hours.filter((hour) => hour.isAuspicious);
  if (hourFilter.value === 'bad') return hours.filter((hour) => !hour.isAuspicious);
  return hours;
});

const starItems = computed(() => {
  const day = detail.value;
  if (!day) return [];
  return [
    {
      label: '值神',
      value: `${day.twelveStar.name} · ${day.twelveStar.ecliptic}${day.twelveStar.luck}`,
    },
    { label: '十二建星', value: day.duty },
    {
      label: '二十八宿',
      value: `${day.twentyEightStar.name} · ${day.twentyEightStar.animal} · ${day.twentyEightStar.zone}`,
    },
    { label: '纳音', value: day.ganzhi.naYin },
    { label: '六曜', value: day.extras.sixStar },
    { label: '九星', value: day.extras.nineStar },
  ];
});

const metaItems = computed(() => {
  const day = detail.value;
  if (!day) return [];
  return [
    { label: '冲煞', value: day.chongSha },
    { label: '喜神', value: day.directions.joy },
    { label: '财神', value: day.directions.wealth },
    { label: '福神', value: day.directions.mascot },
    { label: '阳贵', value: day.directions.yang },
    { label: '阴贵', value: day.directions.yin },
    { label: '月相', value: day.extras.phase },
    { label: '胎神', value: day.extras.fetus },
    { label: '太岁', value: day.extras.jupiter },
    { label: '彭祖百忌', value: day.ganzhi.pengZu },
  ];
});

function refreshDetail(): void {
  if (!tyme.value) return;
  detail.value = getAlmanacDay(tyme.value, selectedDateObject.value);
}

function refreshMarks(year: number, month: number): void {
  if (!tyme.value) return;
  marks.value = getMonthMarks(tyme.value, new Date(year, month - 1, 1));
}

async function init(): Promise<void> {
  loading.value = true;
  loadError.value = '';
  try {
    const module = await loadTyme();
    tyme.value = module;
    refreshDetail();
    refreshMarks(viewMonth.value.year, viewMonth.value.month);
  } catch {
    loadError.value = '万年历数据加载失败，请检查网络后重试。';
  } finally {
    loading.value = false;
  }
}

function selectDate(key: string): void {
  if (!parseDateKey(key)) return;
  selectedDate.value = key;
}

function selectDateFromPicker(value: number | null): void {
  if (value === null) return;
  selectDate(toDateKey(new Date(value)));
}

function goToday(): void {
  selectDate(todayKey);
}

function onMonthChange(monthKey: string): void {
  const [year, month] = monthKey.split('-').map(Number);
  if (!year || !month) return;
  if (year === viewMonth.value.year && month === viewMonth.value.month) return;
  viewMonth.value = { year, month };
  refreshMarks(year, month);
}

watch(selectedDate, (key) => {
  const parts = parseDateKey(key);
  if (!parts) return;
  viewMonth.value = { year: parts.year, month: parts.month };
  datePickerValue.value = new Date(parts.year, parts.month - 1, parts.day).getTime();
  refreshDetail();
  refreshMarks(parts.year, parts.month);
});

onMounted(() => void init());

function showCopyHint(): void {
  toast.info('可在右侧黄历卡片中查看完整宜忌与方位');
}
</script>

<template>
  <div class="almanac-page">
    <header class="page-head">
      <div>
        <h1 class="page-title">万年历</h1>
        <p class="page-sub">干支节气 · 宜忌冲煞 · 十二时辰，全部由 tyme4ts 在本地推算</p>
      </div>
      <div class="head-actions">
        <WbDatePicker
          v-model="datePickerValue"
          class="date-jump"
          placeholder="跳转日期"
          aria-label="跳转到指定日期"
          @update:model-value="selectDateFromPicker"
        />
        <WbButton variant="glass" @click="goToday">
          <template #icon><WbIcon name="calendar" :size="15" /></template>
          今天
        </WbButton>
      </div>
    </header>

    <div v-if="loading" class="state-box">
      <WbLoading size="lg" label="正在加载万年历…" />
    </div>

    <WbEmpty v-else-if="loadError" icon="info" title="万年历暂时不可用" :description="loadError">
      <WbButton @click="init">重新加载</WbButton>
    </WbEmpty>

    <div v-else-if="detail" class="almanac-grid">
      <!-- ==================== 月历 ==================== -->
      <WbCard class="calendar-card">
        <template #header>
          <div class="card-head">
            <div class="card-head__title">
              <WbIcon name="calendar" :size="15" />
              <span>月历</span>
            </div>
            <span class="card-head__hint">点选日期查看黄历</span>
          </div>
        </template>

        <WbCalendar
          v-model="selectedDate"
          :events="calendarEvents"
          selection-shape="square"
          @month-change="onMonthChange"
        >
          <template #day-extra="{ dateKey }">
            <span class="lunar-mark" :class="{ 'is-term': markFor(dateKey)?.isTermDay }">
              {{ markFor(dateKey)?.label ?? '' }}
            </span>
          </template>
        </WbCalendar>

        <div class="calendar-legend">
          <span><i class="legend-dot is-term-dot" />节气</span>
          <span><i class="legend-dot is-good-dot" />宜多</span>
          <span><i class="legend-dot is-bad-dot" />忌多</span>
        </div>
      </WbCard>

      <!-- ==================== 当日黄历 ==================== -->
      <div class="detail-column">
        <WbCard class="detail-card">
          <template #header>
            <div class="card-head">
              <div class="card-head__title">
                <WbIcon name="sun" :size="15" />
                <span>当日黄历</span>
              </div>
              <WbButton size="sm" variant="ghost" @click="showCopyHint">查看说明</WbButton>
            </div>
          </template>

          <div class="day-hero">
            <div class="day-hero__main">
              <div class="day-hero__date">{{ detail.dateKey }}</div>
              <div class="day-hero__solar">{{ detail.solarLabel }}</div>
              <div class="day-hero__lunar">{{ detail.lunarLabel }}</div>
            </div>
            <div class="day-hero__badges">
              <WbTag v-if="detail.term.isTermDay" tone="purple">
                交节 · {{ detail.term.name }}
              </WbTag>
              <WbTag v-else tone="blue">{{ detail.term.name }}</WbTag>
              <WbTag tone="orange">{{ detail.lunar.zodiac }}年</WbTag>
              <WbTag v-if="detail.lunar.festival" tone="pink">
                {{ detail.lunar.festival }}
              </WbTag>
              <WbTag v-if="detail.lunar.isLeap" tone="purple">闰月</WbTag>
            </div>
          </div>

          <div class="pillar-row">
            <div class="pillar">
              <span class="pillar__label">年柱</span>
              <strong>{{ detail.ganzhi.year }}</strong>
            </div>
            <div class="pillar">
              <span class="pillar__label">月柱</span>
              <strong>{{ detail.ganzhi.month }}</strong>
            </div>
            <div class="pillar">
              <span class="pillar__label">日柱</span>
              <strong>{{ detail.ganzhi.day }}</strong>
            </div>
            <div class="pillar pillar--wide">
              <span class="pillar__label">干支</span>
              <strong>{{ detail.ganzhi.pillars }}</strong>
            </div>
          </div>

          <div class="taboo-grid">
            <section class="taboo taboo--good">
              <h3><WbIcon name="check" :size="14" />宜</h3>
              <div class="tag-list">
                <WbTag v-for="item in detail.recommends" :key="item" tone="green" size="sm">
                  {{ item }}
                </WbTag>
                <span v-if="!detail.recommends.length" class="taboo__empty">暂无</span>
              </div>
            </section>
            <section class="taboo taboo--bad">
              <h3><WbIcon name="close" :size="14" />忌</h3>
              <div class="tag-list">
                <WbTag v-for="item in detail.avoids" :key="item" tone="red" size="sm">
                  {{ item }}
                </WbTag>
                <span v-if="!detail.avoids.length" class="taboo__empty">暂无</span>
              </div>
            </section>
          </div>

          <div class="meta-section">
            <h3 class="section-title">神煞与方位</h3>
            <div class="meta-grid">
              <div v-for="item in starItems" :key="item.label" class="meta-item">
                <span class="meta-item__label">{{ item.label }}</span>
                <span class="meta-item__value">{{ item.value }}</span>
              </div>
            </div>
          </div>

          <div class="meta-section">
            <h3 class="section-title">黄历参数</h3>
            <div class="meta-grid">
              <div v-for="item in metaItems" :key="item.label" class="meta-item">
                <span class="meta-item__label">{{ item.label }}</span>
                <span class="meta-item__value">{{ item.value }}</span>
              </div>
            </div>
          </div>

          <div class="gods-grid">
            <section>
              <h3 class="section-title">吉神宜趋</h3>
              <div class="tag-list">
                <WbTag v-for="item in detail.gods.auspicious" :key="item" tone="green" size="sm">
                  {{ item }}
                </WbTag>
                <span v-if="!detail.gods.auspicious.length" class="taboo__empty">暂无</span>
              </div>
            </section>
            <section>
              <h3 class="section-title">凶煞宜忌</h3>
              <div class="tag-list">
                <WbTag v-for="item in detail.gods.inauspicious" :key="item" tone="red" size="sm">
                  {{ item }}
                </WbTag>
                <span v-if="!detail.gods.inauspicious.length" class="taboo__empty">暂无</span>
              </div>
            </section>
          </div>
        </WbCard>

        <!-- ==================== 十二时辰 ==================== -->
        <WbCard class="hours-card">
          <template #header>
            <div class="card-head">
              <div class="card-head__title">
                <WbIcon name="clock" :size="15" />
                <span>十二时辰</span>
              </div>
              <WbTag tone="green">黄道 {{ detail.goodHourCount }}/12</WbTag>
            </div>
          </template>

          <WbPill
            v-model="hourFilterValue"
            :options="HOUR_FILTERS"
            size="sm"
            aria-label="筛选时辰吉凶"
          />

          <div class="hours-grid">
            <article
              v-for="hour in visibleHours"
              :key="hour.name"
              class="hour"
              :class="hour.isAuspicious ? 'is-good' : 'is-bad'"
            >
              <div class="hour__head">
                <strong>{{ hour.branch }}时</strong>
                <span>{{ hour.timeRange }}</span>
                <WbTag :tone="hour.isAuspicious ? 'green' : 'red'" size="sm">
                  {{ hour.ecliptic }}{{ hour.luck }}
                </WbTag>
              </div>
              <div class="hour__ganzhi">{{ hour.name }} · {{ hour.twelveStar }}</div>
              <div class="hour__taboo">
                <span class="hour__yi"
                  >宜 {{ hour.recommends.slice(0, 3).join('、') || '暂无' }}</span
                >
                <span class="hour__ji">忌 {{ hour.avoids.slice(0, 3).join('、') || '暂无' }}</span>
              </div>
            </article>
          </div>
        </WbCard>
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
.almanac-page {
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
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.head-actions {
  display: flex;
  align-items: center;
  gap: @space-2;
  flex-wrap: wrap;
}

.date-jump {
  width: 190px;
}

.state-box {
  display: grid;
  place-items: center;
  min-height: 320px;
  border-radius: @radius-lg;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
}

.almanac-grid {
  display: grid;
  grid-template-columns: minmax(320px, 400px) minmax(0, 1fr);
  gap: var(--wb-content-gap);
  align-items: start;
}

.detail-column {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
  min-width: 0;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 1;
  gap: @space-3;
}

.card-head__title {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.card-head__hint {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.calendar-card :deep(.wb-calendar__cell) {
  min-height: 68px;
}

.lunar-mark {
  display: block;
  max-width: 100%;
  font-size: 10px;
  line-height: 1.1;
  color: var(--wb-color-text-3);
  .truncate();

  &.is-term {
    color: var(--wb-tone-purple);
    font-weight: 700;
  }
}

.calendar-legend {
  display: flex;
  gap: @space-3;
  margin-top: @space-4;
  padding-top: @space-3;
  border-top: 1px solid var(--wb-glass-border-soft);
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
}

.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;

  &.is-term-dot {
    background: var(--wb-tone-purple);
  }
  &.is-good-dot {
    background: var(--wb-tone-green);
  }
  &.is-bad-dot {
    background: var(--wb-tone-orange);
  }
}

.day-hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;

  padding: @space-4;
  border-radius: @radius-lg;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--wb-color-primary) 13%, transparent),
    color-mix(in srgb, var(--wb-color-text-3) 5%, transparent)
  );
}

.day-hero__date {
  font-size: 26px;
  font-weight: 800;
  letter-spacing: 0.5px;
  color: var(--wb-color-text-1);
}

.day-hero__solar {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-2);
}

.day-hero__lunar {
  margin-top: 5px;
  font-size: 14px;
  font-weight: 700;
  color: var(--wb-color-primary);
}

.day-hero__badges {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.pillar-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: @space-2;
  margin-top: @space-4;
}

.pillar {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: @space-3;
  border-radius: @radius-md;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
  border: 1px solid var(--wb-glass-border-soft);

  strong {
    font-size: 15px;
    color: var(--wb-color-text-1);
  }

  &--wide {
    grid-column: span 1;
  }
}

.pillar__label {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.taboo-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: @space-3;
  margin-top: @space-4;
}

.taboo {
  padding: @space-3;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);

  h3 {
    display: flex;
    align-items: center;
    gap: 5px;
    margin-bottom: @space-2;
    font-size: 13px;
    font-weight: 700;
  }

  &--good {
    background: color-mix(in srgb, var(--wb-tone-green) 8%, transparent);
    h3 {
      color: var(--wb-tone-green);
    }
  }

  &--bad {
    background: color-mix(in srgb, var(--wb-tone-red) 8%, transparent);
    h3 {
      color: var(--wb-tone-red);
    }
  }
}

.tag-list {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.taboo__empty {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.meta-section {
  margin-top: @space-5;
}

.section-title {
  margin-bottom: @space-3;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--wb-color-text-2);
}

.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: @space-2;
}

.meta-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border-radius: @radius-md;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
}

.meta-item__label {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.meta-item__value {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--wb-color-text-1);
}

.gods-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: @space-5;
  margin-top: @space-5;
}

.hours-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: @space-3;
  margin-top: @space-3;
}

.hour {
  padding: @space-3;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);

  &.is-good {
    background: color-mix(in srgb, var(--wb-tone-green) 7%, transparent);
  }

  &.is-bad {
    background: color-mix(in srgb, var(--wb-tone-red) 7%, transparent);
  }
}

.hour__head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;

  strong {
    font-size: 14px;
    color: var(--wb-color-text-1);
  }

  span {
    flex: 1;
    font-size: 11px;
    color: var(--wb-color-text-3);
  }
}

.hour__ganzhi {
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--wb-color-text-2);
}

.hour__taboo {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  font-size: 11px;
  line-height: 1.5;
}

.hour__yi {
  color: var(--wb-tone-green);
}

.hour__ji {
  color: var(--wb-tone-red);
}

@media (max-width: 1120px) {
  .almanac-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .calendar-card {
    max-width: 520px;
  }
}

@media (max-width: 640px) {
  .head-actions,
  .date-jump {
    width: 100%;
  }

  .day-hero__badges {
    justify-content: flex-start;
  }

  .pillar-row,
  .taboo-grid,
  .gods-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
