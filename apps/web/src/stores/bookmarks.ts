import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  type Bookmark,
  type BookmarkCategoryWithCount,
  type BookmarkMeta,
  type BookmarksExport,
  type CreateBookmarkInput,
  type ImportBookmarksInput,
  type ImportBookmarksResult,
  type Paginated,
  type UpdateBookmarkInput,
} from '@workbench/shared';
import { api } from '../api/client';

/**
 * 收藏前端状态。
 *
 * 与笔记模块的差别：收藏列表项本身就是完整数据（没有「正文」这种大字段），
 * 因此不需要列表态/详情态的分离，一个 `list` 就够了。
 *
 * 另一个差异是**创建前要先抓元数据**：这一步是外网请求，可能慢也可能失败，
 * 所以 `previewMeta` 单独暴露出来给表单用，而不是塞进 `create`。
 */

/** 单页条数 */
const PAGE_SIZE = 60;

export const useBookmarksStore = defineStore('bookmarks', () => {
  const list = ref<Bookmark[]>([]);
  const total = ref(0);
  const loading = ref(false);
  const listError = ref<string | null>(null);

  /** 分类（含数量） */
  const categories = ref<BookmarkCategoryWithCount[]>([]);
  /** 未分类收藏数 */
  const uncategorizedCount = ref(0);

  /** 筛选条件 */
  const keyword = ref('');
  const categoryFilter = ref<string | null>(null);
  const starredOnly = ref(false);

  /** 是否处于筛选中 */
  const hasFilter = computed(
    () => keyword.value !== '' || categoryFilter.value !== null || starredOnly.value,
  );

  /**
   * 拉取列表。
   */
  async function fetchList(): Promise<void> {
    loading.value = true;
    listError.value = null;
    try {
      const result = await api.get<Paginated<Bookmark>>('/bookmarks', {
        pageSize: PAGE_SIZE,
        ...(keyword.value ? { q: keyword.value } : {}),
        ...(categoryFilter.value ? { categoryId: categoryFilter.value } : {}),
        ...(starredOnly.value ? { starred: 'true' } : {}),
      });
      list.value = result.list;
      total.value = result.total;
    } catch (error) {
      listError.value = error instanceof Error ? error.message : '加载收藏失败';
      list.value = [];
    } finally {
      loading.value = false;
    }
  }

  /** 拉取分类与未分类数量 */
  async function fetchCategories(): Promise<void> {
    try {
      categories.value = await api.get<BookmarkCategoryWithCount[]>('/bookmark-categories');
      const uncategorized = await api.get<Paginated<Bookmark>>('/bookmarks', {
        categoryId: 'uncategorized',
        pageSize: 1,
      });
      uncategorizedCount.value = uncategorized.total;
    } catch (error) {
      // 分类拉不到不该让整页不可用，降级为「只显示全部」
      listError.value = error instanceof Error ? error.message : '加载分类失败';
    }
  }

  /** 同时刷新列表与分类 */
  async function refresh(): Promise<void> {
    await Promise.all([fetchList(), fetchCategories()]);
  }

  /**
   * 预抓取元数据（不落库）。
   *
   * @param url 目标地址
   * @returns 抓取结果
   */
  async function previewMeta(url: string): Promise<BookmarkMeta> {
    return api.post<BookmarkMeta>('/bookmarks/fetch-meta', { url });
  }

  /**
   * 创建收藏。
   *
   * @param input 创建入参
   * @returns 新建的收藏
   */
  async function create(input: CreateBookmarkInput): Promise<Bookmark> {
    const created = await api.post<Bookmark>('/bookmarks', input);
    await refresh();
    return created;
  }

  /**
   * 更新收藏。
   *
   * @param id 收藏 id
   * @param patch 待更新字段
   * @returns 更新后的收藏
   */
  async function update(id: string, patch: UpdateBookmarkInput): Promise<Bookmark> {
    const updated = await api.patch<Bookmark>(`/bookmarks/${id}`, patch);
    replaceInList(updated);
    return updated;
  }

  /**
   * 星标切换。
   *
   * @param id 收藏 id
   */
  async function toggleStar(id: string): Promise<void> {
    const updated = await api.post<Bookmark>(`/bookmarks/${id}/star`);
    replaceInList(updated);

    // 处于「只看星标」筛选时，取消星标后该项应当从列表里消失
    if (starredOnly.value) await fetchList();
  }

  /**
   * 刷新某条收藏的元数据。
   *
   * @param id 收藏 id
   */
  async function refreshMeta(id: string): Promise<void> {
    const updated = await api.post<Bookmark>(`/bookmarks/${id}/fetch-meta`);
    replaceInList(updated);
  }

  /**
   * 删除收藏。
   *
   * @param id 收藏 id
   */
  async function remove(id: string): Promise<void> {
    await api.delete(`/bookmarks/${id}`);
    await refresh();
  }

  /* ==================== 批量导入 / 导出 ==================== */

  /**
   * 批量导入书签（浏览器书签 HTML 的解析结果）。
   *
   * 导入后全量刷新：新条目可能分布在任意分类，分类计数也会变。
   *
   * @param input 导入入参（条目 + 归类选项）
   * @returns 导入统计（成功 / 重复跳过 / 非法跳过 / 新建分类数）
   */
  async function importBookmarks(input: ImportBookmarksInput): Promise<ImportBookmarksResult> {
    const result = await api.post<ImportBookmarksResult>('/bookmarks/import', input);
    await refresh();
    return result;
  }

  /**
   * 导出全部收藏（Netscape 书签 HTML）。
   *
   * @returns HTML 全文与条数（文件落盘由视图层负责）
   */
  async function exportBookmarks(): Promise<BookmarksExport> {
    return api.get<BookmarksExport>('/bookmarks/export');
  }

  /**
   * 用最新数据替换列表中的一项。
   *
   * @param updated 更新后的收藏
   */
  function replaceInList(updated: Bookmark): void {
    const index = list.value.findIndex((item) => item.id === updated.id);
    if (index >= 0) list.value[index] = updated;
  }

  /**
   * 设置关键词并重新查询。
   *
   * @param next 关键词
   */
  async function setKeyword(next: string): Promise<void> {
    keyword.value = next;
    await fetchList();
  }

  /**
   * 切换分类筛选。
   *
   * @param categoryId 分类 id / 'uncategorized'；null 表示全部
   */
  async function setCategoryFilter(categoryId: string | null): Promise<void> {
    categoryFilter.value = categoryId;
    await fetchList();
  }

  /**
   * 新建分类。
   *
   * @param name 分类名
   * @throws ApiError 同名分类已存在（服务端的判重**忽略大小写**）
   */
  async function createCategory(name: string): Promise<void> {
    await api.post<BookmarkCategoryWithCount>('/bookmark-categories', { name });
    await fetchCategories();
  }

  /**
   * 重命名分类。
   *
   * @param id 分类 id
   * @param name 新名字
   * @throws ApiError 与已有分类重名
   */
  async function renameCategory(id: string, name: string): Promise<void> {
    await api.patch<BookmarkCategoryWithCount>(`/bookmark-categories/${id}`, { name });
    await fetchCategories();
  }

  /**
   * 删除分类。
   *
   * ★ 被删的正好是**当前筛选的分类**时，必须把筛选复位。
   *
   * 否则后续请求会带着一个已经不存在的 id 去查，结果是一片空白，
   * 而工具栏上「全部」也没有高亮 —— 用户看到的是「既没选中任何分类、
   * 又什么都没有」的列表，除了刷新没有别的办法恢复。
   *
   * 服务端只解除关联（外键 `onDelete: 'set null'`），收藏本身不会删，
   * 因此列表也要刷新：那些收藏现在归入未分类。
   *
   * @param id 分类 id
   */
  async function removeCategory(id: string): Promise<void> {
    await api.delete(`/bookmark-categories/${id}`);

    // 先复位筛选再刷新，避免用已删除的 id 发一次注定为空的查询
    if (categoryFilter.value === id) categoryFilter.value = null;

    await refresh();
  }

  /** 切换「只看星标」 */
  async function toggleStarredFilter(): Promise<void> {
    starredOnly.value = !starredOnly.value;
    await fetchList();
  }

  /** 退出登录时复位 */
  function reset(): void {
    list.value = [];
    total.value = 0;
    categories.value = [];
    uncategorizedCount.value = 0;
    keyword.value = '';
    categoryFilter.value = null;
    starredOnly.value = false;
    listError.value = null;
  }

  return {
    list,
    total,
    loading,
    listError,
    categories,
    uncategorizedCount,
    keyword,
    categoryFilter,
    starredOnly,
    hasFilter,
    fetchList,
    fetchCategories,
    refresh,
    previewMeta,
    create,
    update,
    toggleStar,
    refreshMeta,
    remove,
    importBookmarks,
    exportBookmarks,
    setKeyword,
    setCategoryFilter,
    createCategory,
    renameCategory,
    removeCategory,
    toggleStarredFilter,
    reset,
  };
});
