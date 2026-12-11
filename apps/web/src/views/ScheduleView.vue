<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { compareLocalDates, compareLocalTimes, formatLocalDate } from '@workbench/core';
import {
  SCHEDULE_TYPES,
  SCHEDULE_TYPE_COLORS,
  SCHEDULE_TYPE_LABELS,
  SCHEDULE_TYPE_TONES,
  type CreateScheduleInput,
  type ScheduleEntry,
  type UpdateScheduleInput,
} from '@workbench/shared';
import {
  WbButton,
  WbCalendar,
  WbCard,
  WbDatePicker,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbModal,
  WbSelect,
  WbTag,
  WbTextarea,
  WbTimePicker,
  confirmDialog,
  toast,
} from '@workbench/ui';
import { useScheduleStore } from '../stores/schedule';

/** 日程 store：日期筛选值以本地 `YYYY-MM-DD` 字符串保存 */
const store = useScheduleStore();

type ScheduleTypeKey = (typeof SCHEDULE_TYPES)[number];
type FilterType = ScheduleTypeKey | 'all';

/** WbSelect 只吃字符串，枚举写回时再收窄 */
interface SelectOption {
  value: string;
  label: string;
  dotColor?: string;
}

const FILTER_TYPE_OPTIONS: SelectOption[] = [
  { value: 'all', label: '全部类型' },
  ...SCHEDULE_TYPES.map((type) => ({
    value: type,
    label: SCHEDULE_TYPE_LABELS[type],
    dotColor: SCHEDULE_TYPE_COLORS[type],
  })),
];
const ENTRY_TYPE_OPTIONS: SelectOption[] = SCHEDULE_TYPES.map((type) => ({
  value: type,
  label: SCHEDULE_TYPE_LABELS[type],
  dotColor: SCHEDULE_TYPE_COLORS[type],
}));

/** 筛选区：WbDatePicker 用本地时间戳，写回 store 时再转成日期键 */
const fromTs = ref<number | null>(toLocalTimestamp(store.from));
const toTs = ref<number | null>(toLocalTimestamp(store.to));
const typeDraft = ref<FilterType>('all');
const appliedType = ref<FilterType>('all');

/** 弹窗表单草稿 */
const draft = reactive({
  title: '',
  type: 'other' as ScheduleTypeKey,
  dateTs: null as number | null,
  startTime: '',
  endTime: '',
  note: '',
});

const modalVisible = ref(false);
const editingId = ref<string | null>(null);

const modalTitle = computed(() => (editingId.value ? '编辑日程' : '新建日程'));

/** 是否已应用任何筛选（决定空态文案） */
const hasAppliedFilter = computed(
  () => store.from !== '' || store.to !== '' || appliedType.value !== 'all',
);

/** 日期区间由 store 向服务端筛；类型契约没有查询参数，在客户端收窄 */
const visibleItems = computed(() => {
  const activeType = appliedType.value;
  return activeType === 'all'
    ? store.items
    : store.items.filter((item) => item.type === activeType);
});

/** 月历标记：文案与颜色都取自共享常量，业务层不写死 */
const calendarEvents = computed(() =>
  visibleItems.value.map((item) => ({
    date: item.date,
    label: SCHEDULE_TYPE_LABELS[item.type] + ' · ' + item.title,
    color: SCHEDULE_TYPE_COLORS[item.type],
  })),
);

/** 只有单日筛选才高亮某一天；范围筛选时展示区间起始月 */
const calendarValue = computed(() => store.from || null);

/** 按日期分组；组内全天日程在前，其余按开始时间升序 */
const groups = computed(() => {
  const byDate = new Map<string, ScheduleEntry[]>();
  for (const item of visibleItems.value) {
    const list = byDate.get(item.date) ?? [];
    list.push(item);
    byDate.set(item.date, list);
  }

  return Array.from(byDate, ([date, list]) => ({
    date,
    items: [...list].sort((a, b) => {
      const aAllDay = a.startTime === null;
      const bAllDay = b.startTime === null;
      if (aAllDay !== bAllDay) return aAllDay ? -1 : 1;
      return (
        compareLocalTimes(a.startTime ?? '', b.startTime ?? '') ||
        compareLocalTimes(a.endTime ?? '', b.endTime ?? '')
      );
    }),
  })).sort((a, b) => compareLocalDates(a.date, b.date));
});

const listHeading = computed(() =>
  store.from && store.from === store.to ? `${store.from} 的日程` : '日程列表',
);

/**
 * 日期键 → 本地时间戳。
 *
 * 不能用 `new Date('YYYY-MM-DD')`（按 UTC 解析），也不要按 UTC 序列化日期；
 * 这里按本地年月日构造，保证与 WbDatePicker 的解析/格式化口径一致。
 */
function toLocalTimestamp(value: string): number | null {
  if (!value) return null;
  const [year = 0, month = 1, day = 1] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day).getTime();
}

/** 列表里的时间区间文案 */
function timeLabel(item: ScheduleEntry): string {
  if (!item.startTime && !item.endTime) return '全天';
  if (item.startTime && item.endTime) return `${item.startTime} - ${item.endTime}`;
  return item.startTime ? `${item.startTime} -` : `- ${item.endTime ?? ''}`;
}

/** 统一加载入口，避免重复写失败提示 */
async function reload(): Promise<void> {
  try {
    await store.load();
  } catch {
    toast.error('加载日程失败');
  }
}

/** WbSelect 抛出字符串，写回草稿前收窄到契约类型 */
function applyFilterType(value: string): void {
  typeDraft.value = value as FilterType;
}

function applyEntryType(value: string): void {
  draft.type = value as ScheduleTypeKey;
}

/** 应用筛选：时间戳格式化为本地日期键后交给 store */
async function applyFilters(): Promise<void> {
  const from = fromTs.value === null ? '' : formatLocalDate(fromTs.value);
  const to = toTs.value === null ? '' : formatLocalDate(toTs.value);
  if (from && to && compareLocalDates(from, to) > 0) {
    toast.error('起始日期不能晚于结束日期');
    return;
  }

  store.from = from;
  store.to = to;
  appliedType.value = typeDraft.value;
  await reload();
}

/** 清除筛选并重新拉取 */
async function clearFilters(): Promise<void> {
  fromTs.value = null;
  toTs.value = null;
  typeDraft.value = 'all';
  appliedType.value = 'all';
  store.from = '';
  store.to = '';
  await reload();
}

/** 点击月历某天：设为单日筛选，并同步两个日期选择器 */
async function selectDay(dateKey: string): Promise<void> {
  fromTs.value = toLocalTimestamp(dateKey);
  toTs.value = fromTs.value;
  store.from = dateKey;
  store.to = dateKey;
  await reload();
}

/** 打开新建弹窗 */
function openCreate(): void {
  editingId.value = null;
  draft.title = '';
  draft.type = 'other';
  draft.dateTs = Date.now();
  draft.startTime = '';
  draft.endTime = '';
  draft.note = '';
  modalVisible.value = true;
}

/** 打开编辑弹窗，回填已有日程 */
function openEdit(item: ScheduleEntry): void {
  editingId.value = item.id;
  draft.title = item.title;
  draft.type = item.type;
  draft.dateTs = toLocalTimestamp(item.date) ?? Date.now();
  draft.startTime = item.startTime ?? '';
  draft.endTime = item.endTime ?? '';
  draft.note = item.note;
  modalVisible.value = true;
}

/** 客户端校验并构造提交数据 */
function buildInput(): CreateScheduleInput | null {
  const title = draft.title.trim();
  if (!title) {
    toast.error('请输入日程标题');
    return null;
  }
  const dateTs = draft.dateTs;
  if (dateTs === null) {
    toast.error('请选择日程日期');
    return null;
  }

  const startTime = draft.startTime || null;
  const endTime = draft.endTime || null;
  if (endTime && !startTime) {
    toast.error('请填写开始时间');
    return null;
  }
  if (startTime && endTime && compareLocalTimes(startTime, endTime) >= 0) {
    toast.error('开始时间必须早于结束时间');
    return null;
  }

  return {
    title,
    type: draft.type,
    date: formatLocalDate(dateTs),
    startTime,
    endTime,
    note: draft.note.trim(),
  };
}

/** 保存新建 / 编辑 */
async function submit(): Promise<void> {
  const input = buildInput();
  if (!input) return;

  const id = editingId.value;
  try {
    if (id) {
      const patch: UpdateScheduleInput = { ...input };
      await store.update(id, patch);
    } else {
      const payload: CreateScheduleInput = input;
      await store.create(payload);
    }
    modalVisible.value = false;
    toast.success(id ? '已更新日程' : '已创建日程');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '保存日程失败');
  }
}

/** 删除日程（二次确认） */
async function onDelete(item: ScheduleEntry): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这条日程？',
    description: `「${item.title}」将被删除，此操作不可撤销。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(item.id);
    toast.success('已删除日程');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除日程失败');
  }
}

onMounted(() => {
  void reload();
});
</script>

<template>
  <div class="schedule">
    <!-- ==================== 页头 ==================== -->
    <header class="page-head">
      <div>
        <h1 class="page-title">日程</h1>
        <p class="page-sub">共 {{ store.items.length }} 条日程</p>
      </div>

      <WbButton @click="openCreate">
        <template #icon><WbIcon name="plus" :size="15" /></template>
        新建日程
      </WbButton>
    </header>

    <!-- ==================== 筛选区 ==================== -->
    <WbCard class="filter-card">
      <div class="filter-row">
        <div class="filter-field">
          <span class="filter-label">起始日期</span>
          <WbDatePicker
            v-model="fromTs"
            aria-label="起始日期"
            placeholder="选择起始日期"
            :max="toTs"
          />
        </div>

        <span class="filter-sep">至</span>

        <div class="filter-field">
          <span class="filter-label">结束日期</span>
          <WbDatePicker
            v-model="toTs"
            aria-label="结束日期"
            placeholder="选择结束日期"
            :min="fromTs"
          />
        </div>

        <div class="filter-field filter-field--type">
          <span class="filter-label">日程类型</span>
          <WbSelect
            :model-value="typeDraft"
            :options="FILTER_TYPE_OPTIONS"
            size="sm"
            aria-label="日程类型筛选"
            @update:model-value="applyFilterType"
          />
        </div>

        <div class="filter-actions">
          <WbButton size="sm" :disabled="store.loading" @click="applyFilters">
            <template #icon><WbIcon name="search" :size="14" /></template>
            应用筛选
          </WbButton>
          <WbButton size="sm" variant="ghost" :disabled="store.loading" @click="clearFilters">
            <template #icon><WbIcon name="refresh" :size="14" /></template>
            清除筛选
          </WbButton>
        </div>
      </div>
    </WbCard>

    <!-- ==================== 月历 + 列表 ==================== -->
    <div class="main-layout">
      <WbCard class="calendar-card">
        <template #header>
          <div class="calendar-head">
            <h2 class="calendar-title">日历</h2>
            <span class="calendar-hint">点选日期查看当天日程</span>
          </div>
        </template>

        <WbCalendar
          :model-value="calendarValue"
          :events="calendarEvents"
          selection-shape="square"
          highlight-today
          highlight-event-days
          @update:model-value="selectDay"
        >
          <template #day-extra="{ hiddenCount }">
            <span v-if="hiddenCount > 0" class="calendar-more">+{{ hiddenCount }}</span>
          </template>
        </WbCalendar>
      </WbCard>

      <WbCard class="list-card">
        <template #header>
          <div class="list-head">
            <div>
              <h2 class="list-title">{{ listHeading }}</h2>
              <p class="list-sub">按日期分组 · 全天日程优先</p>
            </div>
            <span class="list-count">{{ visibleItems.length }} 条</span>
          </div>
        </template>

        <div v-if="store.loading && visibleItems.length === 0" class="loading-hint">加载中…</div>

        <WbEmpty
          v-else-if="groups.length === 0"
          v-bind="{
            icon: hasAppliedFilter ? 'search' : 'calendar',
            title: hasAppliedFilter ? '当前筛选下没有日程' : '还没有日程',
            description: hasAppliedFilter
              ? '换一个日期范围或类型，或清除筛选查看全部日程。'
              : '把要做的事情记下来，按日期安排好每一天。',
          }"
        >
          <WbButton v-if="hasAppliedFilter" size="sm" variant="glass" @click="clearFilters">
            清除筛选
          </WbButton>
          <WbButton v-else size="sm" @click="openCreate">
            <template #icon><WbIcon name="plus" :size="15" /></template>
            新建第一条
          </WbButton>
        </WbEmpty>

        <div v-else class="schedule-groups">
          <section v-for="group in groups" :key="group.date" class="schedule-group">
            <h3 class="group-date">
              <WbIcon name="calendar" :size="15" />
              {{ group.date }}
              <span class="group-count">{{ group.items.length }} 条</span>
            </h3>

            <div class="entry-list">
              <article v-for="item in group.items" :key="item.id" class="entry">
                <div class="entry-time">{{ timeLabel(item) }}</div>
                <div class="entry-main">
                  <div class="entry-meta">
                    <WbTag size="sm" :tone="SCHEDULE_TYPE_TONES[item.type]">
                      {{ SCHEDULE_TYPE_LABELS[item.type] }}
                    </WbTag>
                    <h4 class="entry-title">{{ item.title }}</h4>
                    <p v-if="item.note" class="entry-note">{{ item.note }}</p>
                  </div>
                </div>
                <div class="entry-actions">
                  <WbIconButton icon="edit" label="编辑日程" size="sm" @click="openEdit(item)" />
                  <WbIconButton
                    icon="trash"
                    label="删除日程"
                    size="sm"
                    :disabled="store.saving"
                    @click="onDelete(item)"
                  />
                </div>
              </article>
            </div>
          </section>
        </div>
      </WbCard>
    </div>

    <!-- ==================== 新建 / 编辑弹窗 ==================== -->
    <WbModal
      :model-value="modalVisible"
      v-bind="{ title: modalTitle }"
      size="md"
      @update:model-value="(visible: boolean) => !visible && (modalVisible = false)"
    >
      <div class="form">
        <div class="form-field">
          <span class="form-label">标题</span>
          <WbInput
            v-model="draft.title"
            :maxlength="100"
            aria-label="日程标题"
            placeholder="要安排什么？"
          />
        </div>

        <div class="form-row">
          <div class="form-field">
            <span class="form-label">类型</span>
            <WbSelect
              :model-value="draft.type"
              :options="ENTRY_TYPE_OPTIONS"
              aria-label="日程类型"
              @update:model-value="applyEntryType"
            />
          </div>
          <div class="form-field">
            <span class="form-label">日期</span>
            <WbDatePicker v-model="draft.dateTs" aria-label="日程日期" placeholder="选择日期" />
          </div>
        </div>

        <div class="form-row">
          <div class="form-field">
            <span class="form-label">开始时间</span>
            <WbTimePicker
              v-model="draft.startTime"
              :step="15"
              aria-label="开始时间"
              placeholder="留空表示全天"
            />
          </div>
          <div class="form-field">
            <span class="form-label">结束时间</span>
            <WbTimePicker
              v-model="draft.endTime"
              :step="15"
              aria-label="结束时间"
              placeholder="留空表示未指定"
            />
          </div>
        </div>

        <p class="form-hint">起止时间都留空即为全天日程；填写时结束时间必须晚于开始时间。</p>

        <div class="form-field">
          <span class="form-label">备注</span>
          <WbTextarea
            v-model="draft.note"
            :rows="3"
            :maxlength="1000"
            :resizable="false"
            aria-label="日程备注"
            placeholder="补充说明（选填）"
          />
        </div>
      </div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="store.saving" @click="submit">保存</WbButton>
      </template>
    </WbModal>
  </div>
</template>

<style scoped lang="less">
.schedule {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.filter-card :deep(.wb-card__body) {
  padding: @space-3 @space-4;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: @space-3;
}

.filter-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 150px;
}

.filter-field--type {
  min-width: 140px;
}

.filter-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.filter-sep {
  padding-bottom: 11px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.filter-actions {
  display: flex;
  gap: @space-2;
  margin-left: auto;
  padding-bottom: 2px;
}

.main-layout {
  display: grid;
  grid-template-columns: minmax(320px, 420px) minmax(0, 1fr);
  align-items: start;
  gap: @space-4;
}

.calendar-card :deep(.wb-card__body) {
  padding: @space-4;
}

.calendar-head,
.list-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-3;
  width: 100%;
}

.calendar-title,
.list-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.calendar-hint,
.list-sub,
.list-count {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.calendar-hint {
  margin-top: 3px;
}

.calendar-more {
  flex: none;
  margin-left: 2px;
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
  color: var(--wb-color-text-3);
}

.list-card :deep(.wb-card__body) {
  min-height: 320px;
}

.list-sub {
  margin: 3px 0 0;
}

.loading-hint {
  padding: @space-6;
  text-align: center;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.schedule-groups {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.schedule-group {
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

.group-date {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.group-count {
  margin-left: 6px;
  font-size: 12px;
  font-weight: 400;
  color: var(--wb-color-text-3);
}

.entry-list {
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

.entry {
  display: flex;
  align-items: center;
  gap: @space-3;
  padding: @space-3 @space-4;
  border: 1px solid var(--wb-glass-border-soft);
  border-radius: @radius-md;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
  transition:
    background @dur-base ease,
    border-color @dur-base ease;

  &:hover {
    border-color: color-mix(in srgb, var(--wb-color-primary) 35%, transparent);
  }
}

.entry-time {
  flex: none;
  min-width: 108px;
  font-size: 12.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--wb-color-primary);
}

.entry-main {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}

.entry-meta {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: @space-3;
  min-width: 0;
}

.entry-title {
  flex: 0 1 auto;
  margin: 0;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  overflow-wrap: anywhere;
}

.entry-note {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entry-actions {
  display: flex;
  flex: none;
  gap: @space-2;
}

.form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: @space-3;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);
}

.form-hint {
  margin: 0;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

@media (max-width: 960px) {
  .main-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .filter-actions {
    width: 100%;
    margin-left: 0;
  }
}

@media (max-width: 720px) {
  .entry {
    flex-wrap: wrap;
  }

  .entry-actions {
    width: 100%;
    justify-content: flex-end;
  }

  .form-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
