import { defineStore } from 'pinia';
import { reactive } from 'vue';
import { normalizeTagName } from '@workbench/core';
import { ERROR_CODES, type Tag, type TagScope, type TagWithUsage } from '@workbench/shared';
import { ApiError, api } from '../api/client';

/**
 * 标签字典（按作用域隔离）。
 *
 * ## 为什么单独一个 store
 *
 * 标签选择器（TagPicker）会出现在多个界面里。每个界面各自拉一份
 * `/tags` 会导致：在笔记里新建了一个标签，切到待办时它不在候选里 ——
 * 直到那一页刷新。集中到 store 后，同一作用域内全局只有一份字典。
 *
 * ## 按作用域隔离
 *
 * `todo` / `note` / `bookmark` 各有**独立字典**（后端按 scope 过滤，
 * 同名标签在不同模块互不冲突）。每个作用域的加载态也独立 ——
 * 打开笔记页只拉 note 字典，不必等 todo 的那份。
 *
 * ## 只拉一次
 *
 * 标签的变化频率极低（人不会每分钟建一个标签），因此 `load()` 默认
 * 只在第一次调用时请求。新建标签时会把结果**直接并入本地字典**，
 * 不必等下一次请求。
 */
export const useTagsStore = defineStore('tags', () => {
  /** 按作用域分开的字典 */
  const lists = reactive<Record<TagScope, TagWithUsage[]>>({
    todo: [],
    note: [],
    bookmark: [],
  });

  /** 每个作用域独立的加载态 */
  const loading = reactive<Record<TagScope, boolean>>({
    todo: false,
    note: false,
    bookmark: false,
  });

  /** 是否已经成功拉过一次（「没有标签」也是有效结果，不能用 list 长度判断） */
  const loaded = reactive<Record<TagScope, boolean>>({
    todo: false,
    note: false,
    bookmark: false,
  });

  /**
   * 取某作用域的字典（响应式引用，可直接用于 computed/computed 链）。
   *
   * @param scope 标签作用域
   * @returns 该作用域的标签列表
   */
  function listFor(scope: TagScope): TagWithUsage[] {
    return lists[scope];
  }

  /**
   * @param scope 标签作用域
   * @returns 该作用域是否正在加载
   */
  function isLoading(scope: TagScope): boolean {
    return loading[scope];
  }

  /**
   * @param scope 标签作用域
   * @returns 该作用域是否已成功拉取过
   */
  function isLoaded(scope: TagScope): boolean {
    return loaded[scope];
  }

  /**
   * 拉取某作用域的标签字典。
   *
   * @param scope 标签作用域
   * @param force 是否强制刷新（默认只拉一次）
   */
  async function load(scope: TagScope, force = false): Promise<void> {
    if (loading[scope]) return;
    if (loaded[scope] && !force) return;

    loading[scope] = true;

    try {
      lists[scope] = await api.get<TagWithUsage[]>(`/tags?scope=${scope}`);
      loaded[scope] = true;
    } catch {
      /*
       * 静默失败：标签拉不到不该挡住建笔记或待办。
       * 选择器里会显示成「没有可选标签」，而用户仍然可以新建一个。
       */
    } finally {
      loading[scope] = false;
    }
  }

  /**
   * 新建标签（落在指定作用域）。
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
   * @param scope 标签作用域
   * @returns 新建或已存在的标签
   * @throws Error 名称为空
   * @throws ApiError 其他失败（网络、名称过长等）
   */
  async function create(name: string, scope: TagScope): Promise<Tag> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error('标签名不能为空');

    try {
      const created = await api.post<Tag>('/tags', { name: trimmed, scope });

      // 新标签的用量必然是 0；直接并入字典，选择器无需再拉一次
      lists[scope] = [...lists[scope], { ...created, usageCount: 0 }];
      return created;
    } catch (error) {
      if (error instanceof ApiError && error.code === ERROR_CODES.CONFLICT) {
        // 本地字典过期了 —— 刷新后按归一化名字找回那一个
        await load(scope, true);

        const existing = lists[scope].find(
          (tag) => normalizeTagName(tag.name) === normalizeTagName(trimmed),
        );
        if (existing) return existing;
      }

      throw error;
    }
  }

  /**
   * 删除标签（从字典移除，所有关联由服务端级联解除）。
   *
   * 调用方负责先弹确认框 —— 删除会波及所有挂着它的内容，
   * 不是可随手点的操作。
   *
   * @param id 标签 id
   * @param scope 标签作用域
   */
  async function remove(id: string, scope: TagScope): Promise<void> {
    await api.delete(`/tags/${id}`);

    // 本地字典同步移除，选择器立刻反映（不必等下次强刷）
    lists[scope] = lists[scope].filter((tag) => tag.id !== id);
  }

  /** 清空（登出时调用） */
  function reset(): void {
    for (const scope of ['todo', 'note', 'bookmark'] as const) {
      lists[scope] = [];
      loaded[scope] = false;
      loading[scope] = false;
    }
  }

  return {
    listFor,
    isLoading,
    isLoaded,
    load,
    create,
    remove,
    reset,
  };
});
