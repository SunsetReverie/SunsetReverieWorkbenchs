import { ref } from 'vue';
import { defineStore } from 'pinia';
import { formatLocalDate } from '@workbench/core';
import type { CreateScheduleInput, ScheduleEntry, UpdateScheduleInput } from '@workbench/shared';
import { api } from '../api/client';

/**
 * 日程 store。
 *
 * 日期区间以本地 `YYYY-MM-DD` 字符串保存 —— 与接口契约一致，
 * 不在这里转成 Unix 毫秒，避免 UTC 日期把东八区凌晨算成前一天。
 */
export const useScheduleStore = defineStore('schedule', () => {
  const items = ref<ScheduleEntry[]>([]);
  /** 今日日程（仪表盘独立拉取，不共享 items 的日期筛选） */
  const todayItems = ref<ScheduleEntry[]>([]);
  /** 筛选起始日期；空串表示不限 */
  const from = ref('');
  /** 筛选结束日期；空串表示不限 */
  const to = ref('');
  const loading = ref(false);
  const saving = ref(false);

  /** 拉取当前筛选下的日程 */
  async function load(): Promise<void> {
    loading.value = true;
    try {
      const params: Record<string, unknown> = { limit: 100 };
      if (from.value) params.from = from.value;
      if (to.value) params.to = to.value;
      items.value = await api.get<ScheduleEntry[]>('/schedules', params);
    } finally {
      loading.value = false;
    }
  }

  /** 拉取今天的日程（仪表盘用；失败由调用方静默处理） */
  async function loadToday(): Promise<void> {
    todayItems.value = await api.get<ScheduleEntry[]>('/schedules', {
      from: formatLocalDate(new Date()),
      to: formatLocalDate(new Date()),
      limit: 100,
    });
  }

  /** 新建日程并刷新列表 */
  async function create(input: CreateScheduleInput): Promise<ScheduleEntry> {
    saving.value = true;
    try {
      const created = await api.post<ScheduleEntry>('/schedules', input);
      await load();
      return created;
    } finally {
      saving.value = false;
    }
  }

  /** 局部更新日程并刷新列表 */
  async function update(id: string, input: UpdateScheduleInput): Promise<ScheduleEntry> {
    saving.value = true;
    try {
      const updated = await api.patch<ScheduleEntry>(`/schedules/${id}`, input);
      await load();
      return updated;
    } finally {
      saving.value = false;
    }
  }

  /** 删除日程并刷新列表 */
  async function remove(id: string): Promise<void> {
    saving.value = true;
    try {
      await api.delete(`/schedules/${id}`);
      await load();
    } finally {
      saving.value = false;
    }
  }

  /** 布局层统一重置入口 */
  function reset(): void {
    items.value = [];
    todayItems.value = [];
    from.value = '';
    to.value = '';
    loading.value = false;
    saving.value = false;
  }

  return {
    items,
    todayItems,
    from,
    to,
    loading,
    saving,
    load,
    loadToday,
    create,
    update,
    remove,
    reset,
  };
});
