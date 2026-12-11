<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { WbButton, WbModal, WbTimePicker, toast } from '@workbench/ui';
import { useSettingsStore } from '../stores/settings';
import {
  DEFAULT_OFFWORK_TIME,
  DEFAULT_ONWORK_TIME,
  DEFAULT_WORKDAYS,
  OFFWORK_TIME_PATTERN,
  WORKDAY_KEYS,
  type WorkdayKey,
} from '@workbench/shared';

defineOptions({ name: 'OffworkSettingsModal' });

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [];
}>();

const settings = useSettingsStore();
const saving = ref(false);

const WEEKDAY_LABELS: Record<WorkdayKey, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
};
const WEEKDAYS = WORKDAY_KEYS.map((key) => ({ key, label: WEEKDAY_LABELS[key] }));

const draft = reactive({
  start: DEFAULT_ONWORK_TIME,
  end: DEFAULT_OFFWORK_TIME,
  days: [...DEFAULT_WORKDAYS] as WorkdayKey[],
});

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    draft.start = settings.data?.['dashboard.onworkTime'] ?? DEFAULT_ONWORK_TIME;
    draft.end = settings.data?.['dashboard.offworkTime'] ?? DEFAULT_OFFWORK_TIME;
    draft.days = [...(settings.data?.['dashboard.workdays'] ?? DEFAULT_WORKDAYS)].sort(
      (a, b) => a - b,
    ) as WorkdayKey[];
  },
);

const crossDay = computed(() => draft.end <= draft.start);
const todayHint = computed(() => {
  const today = new Date();
  return `今天是周${WEEKDAY_LABELS[today.getDay() as WorkdayKey]}，${today.getMonth() + 1}月${today.getDate()}日 · ${
    crossDay.value ? '下班早于上班时间时按跨天计算' : '下班时间晚于上班时间'
  }`;
});

function toggleDay(day: WorkdayKey): void {
  const index = draft.days.indexOf(day);
  if (index >= 0) draft.days.splice(index, 1);
  else draft.days.push(day);
  draft.days.sort((a, b) => a - b);
}

async function save(): Promise<void> {
  if (!OFFWORK_TIME_PATTERN.test(draft.start) || !OFFWORK_TIME_PATTERN.test(draft.end)) {
    toast.error('请输入合法的上下班时间（HH:mm）');
    return;
  }

  saving.value = true;
  const done = await settings.setKeys({
    'dashboard.onworkTime': draft.start,
    'dashboard.offworkTime': draft.end,
    'dashboard.workdays': [...draft.days].sort((a, b) => a - b),
  });
  saving.value = false;

  if (!done) {
    toast.error(settings.lastError ?? '保存上下班时间失败');
    return;
  }

  toast.success('上下班时间已保存');
  emit('update:modelValue', false);
  emit('saved');
}
</script>

<template>
  <WbModal
    :model-value="modelValue"
    title="上下班时间"
    size="sm"
    @update:model-value="(visible: boolean) => emit('update:modelValue', visible)"
  >
    <div class="offwork-form">
      <div class="offwork-form__times">
        <label class="offwork-form__field">
          <span>上班</span>
          <WbTimePicker v-model="draft.start" :step="15" aria-label="上班时间" />
        </label>
        <label class="offwork-form__field">
          <span>下班</span>
          <WbTimePicker v-model="draft.end" :step="15" aria-label="下班时间" />
        </label>
      </div>

      <p class="offwork-form__hint">{{ todayHint }}</p>

      <div class="offwork-form__weekdays" role="group" aria-label="工作日">
        <button
          v-for="day in WEEKDAYS"
          :key="day.key"
          type="button"
          class="offwork-form__day"
          :class="{ 'is-active': draft.days.includes(day.key) }"
          :aria-pressed="draft.days.includes(day.key)"
          @click="toggleDay(day.key)"
        >
          {{ day.label }}
        </button>
      </div>

      <p class="offwork-form__note">只在这些日子显示倒计时，其余日子显示「休息日」。</p>
    </div>

    <template #footer="{ close }">
      <WbButton variant="glass" @click="close">取消</WbButton>
      <WbButton :loading="saving" @click="save">保存</WbButton>
    </template>
  </WbModal>
</template>

<style scoped lang="less">
.offwork-form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.offwork-form__times {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: @space-3;
}

.offwork-form__field {
  display: flex;
  flex-direction: column;
  gap: 6px;

  font-size: 12px;
  color: var(--wb-color-text-2);

  :deep(.wb-time-picker__trigger) {
    width: 100%;
  }
}

.offwork-form__hint,
.offwork-form__note {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
}

.offwork-form__weekdays {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 6px;
}

.offwork-form__day {
  height: 32px;
  border: 1px solid var(--wb-glass-border-soft);
  border-radius: 10px;
  background: color-mix(in srgb, var(--wb-color-surface-solid) 40%, transparent);

  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  color: var(--wb-color-text-3);
  cursor: pointer;

  transition:
    background @dur-fast @ease-out,
    color @dur-fast @ease-out;

  &.is-active {
    border-color: transparent;
    background: var(--wb-gradient);
    color: var(--wb-color-on-primary);
  }

  &:hover {
    color: var(--wb-color-primary);
  }
}
</style>
