import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { normalizeTagName } from '@workbench/core';
import { ERROR_CODES, type Tag, type TagWithUsage } from '@workbench/shared';
import { ApiError, api } from '../api/client';

/**
 * 标签字典。
 *
 * ## 为什么单独一个 store
 *
 * 标签是**跨模块**的（待办 / 笔记 / 收藏共用一张表），而标签选择器
 * 会出现在多个界面里。每个界面各自拉一份 `/tags` 会导致：
 * 在笔记里新建了一个标签，切到待办时它不在候选里 —— 直到那一页刷新。
 *
 * ## 只拉一次
 *
 * 标签的变化频率极低（人不会每分钟建一个标签），因此 `load()` 默认
 * 只在第一次调用时请求。新建标签时会把结果**直接并入本地字典**，
 * 不必等下一次请求。
 */
export const useTagsStore = defineStore('tags', () => {
  const list = ref<TagWithUsage[]>([]);
  const loading = ref(false);

  /** 是否已经成功拉过一次（「没有标签」也是有效结果，不能用 list 长度判断） */
  const loaded = ref(false);

  /** id → 标签，供渲染名称与颜色 */
  const byId = computed(() => new Map(list.value.map((tag) => [tag.id, tag])));

  /**
   * 拉取标签字典。
   *
   * @param force 是否强制刷新（默认只拉一次）
   */
  async function load(force = false): Promise<void> {
    if (loading.value) return;
    if (loaded.value && !force) return;

    loading.value = true;

    try {
      list.value = await api.get<TagWithUsage[]>('/tags');
      loaded.value = true;
    } catch {
      /*
       * 静默失败：标签拉不到不该挡住建笔记或待办。
       * 选择器里会显示成「没有可选标签」，而用户仍然可以新建一个。
       */
    } finally {
      loading.value = false;
    }
  }

  /**
   * 新建标签。
   *
   * ## 重名冲突时返回已有标签，而不是报错
   *
   * 选择器的判定已经比服务端更宽（大小写不敏感），正常情况下不会撞上冲突。
   * 但**并发的另一个标签页**仍可能刚建过同名标签 —— 那种情况下
   * 用户的意图明明是「我要一个叫 X 的标签」，X 已经存在，
   * 正确的结果就是用它。报一句「标签已存在」然后什么都不做，
   * 会让人以为操作失败了。
   *
   * @param name 标签名（服务端会 trim）
   * @returns 新建或已存在的标签
   * @throws Error 名称为空
   * @throws ApiError 其他失败（网络、名称过长等）
   */
  async function create(name: string): Promise<Tag> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('标签名不能为空');

    try {
      const created = await api.post<Tag>('/tags', { name: trimmed });

      // 新标签的用量必然是 0；直接并入字典，选择器无需再拉一次
      list.value = [...list.value, { ...created, usageCount: 0 }];
      return created;
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.CONFLICT) {
        // 本地字典过期了 —— 刷新后按归一化名字找回那一个
        await load(true);

        const existing = list.value.find(
          (tag) => normalizeTagName(tag.name) === normalizeTagName(trimmed),
        );
        if (existing) return existing;
      }

      throw error;
    }
  }

  /** 清空（登出时调用） */
  function reset(): void {
    list.value = [];
    loaded.value = false;
    loading.value = false;
  }

  return {
    list,
    loading,
    loaded,
    byId,
    load,
    create,
    reset,
  };
});
