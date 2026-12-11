import { ref } from 'vue';
import { defineStore } from 'pinia';
import type {
  CreatePasswordInput,
  PasswordCategory,
  PasswordEntry,
  UpdatePasswordInput,
} from '@workbench/shared';
import { api } from '../api/client';

/**
 * 密码管理器 store。
 *
 * 列表筛选直接走服务端：密码条目属于低频小数据，
 * 但「分类 + 关键词」统一在接口上做，前端就不必维护第二套搜索口径。
 */
export const usePasswordStore = defineStore('password', () => {
  const items = ref<PasswordEntry[]>([]);
  /** 关键词；同时匹配标题、账号、网址与备注（不匹配密码原文） */
  const q = ref('');
  /** 分类筛选；all 表示不限 */
  const category = ref<PasswordCategory | 'all'>('all');
  const loading = ref(false);
  const saving = ref(false);

  /** 拉取当前筛选下的记录 */
  async function load(): Promise<void> {
    loading.value = true;
    try {
      const params: Record<string, unknown> = { limit: 200 };
      if (q.value) params.q = q.value;
      if (category.value !== 'all') params.category = category.value;
      items.value = await api.get<PasswordEntry[]>('/passwords', params);
    } finally {
      loading.value = false;
    }
  }

  /** 新建记录并刷新列表 */
  async function create(input: CreatePasswordInput): Promise<PasswordEntry> {
    saving.value = true;
    try {
      const created = await api.post<PasswordEntry>('/passwords', input);
      await load();
      return created;
    } finally {
      saving.value = false;
    }
  }

  /** 更新记录并刷新列表 */
  async function update(id: string, input: UpdatePasswordInput): Promise<PasswordEntry> {
    saving.value = true;
    try {
      const updated = await api.patch<PasswordEntry>(`/passwords/${id}`, input);
      await load();
      return updated;
    } finally {
      saving.value = false;
    }
  }

  /** 删除记录并刷新列表 */
  async function remove(id: string): Promise<void> {
    saving.value = true;
    try {
      await api.delete(`/passwords/${id}`);
      await load();
    } finally {
      saving.value = false;
    }
  }

  /** 布局层统一重置入口 */
  function reset(): void {
    items.value = [];
    q.value = '';
    category.value = 'all';
    loading.value = false;
    saving.value = false;
  }

  return {
    items,
    q,
    category,
    loading,
    saving,
    load,
    create,
    update,
    remove,
    reset,
  };
});
