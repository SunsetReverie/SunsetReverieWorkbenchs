import { ref } from 'vue';
import { defineStore } from 'pinia';
import { formatLocalDate } from '@workbench/core';
import type { MoodEntry, MoodKey } from '@workbench/shared';
import { api } from '../api/client';

/**
 * 今日心情 store。
 *
 * 日期在**每次保存时**重新取本地日期，而不是在 store 创建时缓存：
 * 应用可能连续开着跨过午夜，缓存的「今天」会把第二天的心情写回昨天。
 */
export const useMoodStore = defineStore('mood', () => {
  const today = ref<MoodEntry | null>(null);
  const history = ref<MoodEntry[]>([]);
  const selectedMood = ref<MoodKey>('good');
  const note = ref('');
  const loading = ref(false);
  const saving = ref(false);

  /** 拉历史列表 */
  async function loadHistory(limit = 30): Promise<void> {
    history.value = await api.get<MoodEntry[]>('/moods', { limit });
  }

  /** 只拉今日记录（仪表盘头像角标用，不附带历史请求） */
  async function loadToday(): Promise<void> {
    const entry = await api.get<MoodEntry | null>('/moods/today');
    today.value = entry;
    if (entry) {
      selectedMood.value = entry.mood;
      note.value = entry.note ?? '';
    }
  }

  /** 同时拉今日记录与历史 */
  async function load(): Promise<void> {
    loading.value = true;
    try {
      await Promise.all([loadToday(), loadHistory()]);
    } finally {
      loading.value = false;
    }
  }

  /** 保存（同一天覆盖） */
  async function save(): Promise<MoodEntry> {
    saving.value = true;
    try {
      const saved = await api.post<MoodEntry>('/moods', {
        date: formatLocalDate(new Date()),
        mood: selectedMood.value,
        note: note.value.trim() || null,
      });
      today.value = saved;
      note.value = saved.note ?? '';
      await loadHistory();
      return saved;
    } finally {
      saving.value = false;
    }
  }

  /** 布局层统一重置入口 */
  function reset(): void {
    today.value = null;
    history.value = [];
    selectedMood.value = 'good';
    note.value = '';
    loading.value = false;
    saving.value = false;
  }

  return {
    today,
    history,
    selectedMood,
    note,
    loading,
    saving,
    load,
    loadToday,
    loadHistory,
    save,
    reset,
  };
});
