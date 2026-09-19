import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  UNREAD_POLL_INTERVAL_MS,
  type Notification,
  type NotificationGroup,
  type NotificationListQuery,
  type NotificationSummary,
  type Paginated,
} from '@workbench/shared';
import { api } from '../api/client';

/**
 * 通知中心。
 *
 * ## 为什么未读数要放在 store 里轮询，而不是各页面自己拉
 *
 * 顶栏的红点属于**全局状态**：用户在笔记页、看板页、AI 页都要看到它。
 * 放在页面里的话，只有打开通知中心那一刻才会更新，红点就成了摆设。
 *
 * ## 轮询的两条克制
 *
 * 1. **页面不可见时暂停**（`visibilitychange`）：切走之后每 30 秒发一次请求
 *    没有任何意义，而这是一个本地服务，反复唤醒它纯属浪费；
 *    切回来时**立即拉一次**，这样看到的是最新状态而不是 30 秒前的。
 * 2. **只拉计数、不拉列表**：轮询的是 `/notifications/unread-count`
 *    （一个整数），列表只在真的打开通知中心时才取。
 */

/** 列表筛选：全部 / 未读 / 三个分组 */
export type NotificationFilter = 'all' | 'unread' | NotificationGroup;

export const useNotificationStore = defineStore('notification', () => {
  /** 当前列表 */
  const items = ref<Notification[]>([]);
  const total = ref(0);
  const page = ref(1);
  const pageSize = 20;

  const filter = ref<NotificationFilter>('all');
  const loading = ref(false);
  const loadingMore = ref(false);

  /** 未读数（顶栏红点） */
  const unread = ref(0);
  /** 未读概览（右侧卡片） */
  const summary = ref<NotificationSummary | null>(null);

  /** 轮询句柄 */
  let timer: ReturnType<typeof setInterval> | null = null;

  /** 是否还有下一页 */
  const hasMore = computed(() => items.value.length < total.value);

  /**
   * 把界面筛选翻译成接口参数。
   *
   * @returns 查询参数
   */
  function queryOf(): NotificationListQuery {
    const base = { page: page.value, pageSize } as NotificationListQuery;

    if (filter.value === 'unread') return { ...base, isRead: false };
    if (filter.value === 'all') return base;

    return { ...base, group: filter.value };
  }

  /**
   * 拉未读数（轮询调用，最轻）。
   */
  async function loadUnread(): Promise<void> {
    try {
      const data = await api.get<{ unread: number }>('/notifications/unread-count');
      unread.value = data.unread;
    } catch {
      /*
       * 轮询失败**静默忽略**。
       *
       * 这是一个 30 秒一次的后台请求，失败时弹 toast 会在断网时
       * 每半分钟骚扰用户一次 —— 而用户对此无能为力。
       * 红点保持上一次的值即可，下一次轮询会自愈。
       */
    }
  }

  /**
   * 拉列表。
   *
   * @param append 是否追加（加载更多）
   */
  async function loadList(append = false): Promise<void> {
    if (append) loadingMore.value = true;
    else loading.value = true;

    try {
      const data = await api.get<Paginated<Notification>>('/notifications', queryOf());

      items.value = append ? [...items.value, ...data.list] : data.list;
      total.value = data.total;
    } finally {
      loading.value = false;
      loadingMore.value = false;
    }
  }

  /**
   * 拉未读概览。
   */
  async function loadSummary(): Promise<void> {
    summary.value = await api.get<NotificationSummary>('/notifications/summary');
  }

  /**
   * 切换筛选（会重置到第一页）。
   *
   * @param next 新的筛选
   */
  async function setFilter(next: NotificationFilter): Promise<void> {
    if (filter.value === next) return;

    filter.value = next;
    page.value = 1;
    await loadList();
  }

  /**
   * 加载下一页。
   */
  async function loadMore(): Promise<void> {
    if (!hasMore.value || loadingMore.value) return;

    page.value += 1;
    await loadList(true);
  }

  /**
   * 打开通知中心时调用：拉列表与概览。
   */
  async function refresh(): Promise<void> {
    page.value = 1;
    await Promise.all([loadList(), loadSummary(), loadUnread()]);
  }

  /**
   * 标记单条已读。
   *
   * 先本地改再发请求（乐观更新）：勾掉未读是高频操作，
   * 等一个往返才变色会显得迟钝。失败时靠 `refresh()` 兜回真实状态 ——
   * 因此这里**不做**乐观回滚（回滚逻辑写错会让列表与服务端长期不一致，
   * 而一次刷新就能自愈的问题不值得引入那个风险）。
   *
   * @param id 通知 id
   */
  async function markRead(id: string): Promise<void> {
    const target = items.value.find((item) => item.id === id);
    if (!target || target.isRead) return;

    target.isRead = true;
    target.readAt = Date.now();
    unread.value = Math.max(0, unread.value - 1);

    try {
      await api.patch(`/notifications/${id}/read`);
    } finally {
      await Promise.all([loadSummary(), loadUnread()]);
    }
  }

  /**
   * 标记单条已读 —— **不要求**该项在当前列表里（顶栏预览菜单用）。
   *
   * markRead 依赖 items 做乐观更新，而预览菜单只拉最新几条、不进 items；
   * 直接复用 markRead 会在 find 不到时静默返回，红点永远不消。
   * 这里只做「发请求 + 未读数减一」，不拉概览 —— 预览菜单的场景里
   * 概览卡不在视野内，下次进通知中心 refresh 自然会刷新。
   *
   * ⚠️ 约定：调用方只在「这条确实未读」时调用（预览数据里有 isRead 可判）。
   *
   * @param id 通知 id
   */
  async function markReadRemote(id: string): Promise<void> {
    unread.value = Math.max(0, unread.value - 1);

    // 当前列表恰好有这条（比如通知中心页开着）时顺带同步，避免两处状态不一致
    const target = items.value.find((item) => item.id === id);
    if (target && !target.isRead) {
      target.isRead = true;
      target.readAt = Date.now();
    }

    await api.patch(`/notifications/${id}/read`);
  }

  /**
   * 全部标记已读。
   */
  async function markAllRead(): Promise<void> {
    await api.post('/notifications/read-all');

    for (const item of items.value) {
      if (!item.isRead) {
        item.isRead = true;
        item.readAt = Date.now();
      }
    }
    unread.value = 0;

    await Promise.all([loadSummary(), loadList()]);
  }

  /**
   * 删除单条。
   *
   * @param id 通知 id
   */
  async function remove(id: string): Promise<void> {
    await api.delete(`/notifications/${id}`);

    items.value = items.value.filter((item) => item.id !== id);
    total.value = Math.max(0, total.value - 1);

    await Promise.all([loadSummary(), loadUnread()]);
  }

  /**
   * 清空全部。
   */
  async function clearAll(): Promise<void> {
    await api.delete('/notifications');

    items.value = [];
    total.value = 0;
    unread.value = 0;

    await Promise.all([loadSummary(), loadList()]);
  }

  /**
   * 开始轮询未读数。
   *
   * 重复调用安全（已启动时为空操作）。
   */
  function startPolling(): void {
    if (timer !== null) return;

    timer = setInterval(() => {
      // 页面不可见时不发请求（见文件头）
      if (document.visibilityState === 'visible') void loadUnread();
    }, UNREAD_POLL_INTERVAL_MS);

    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  /** 页面重新可见时立刻拉一次，填上暂停期间的空白 */
  function onVisibilityChange(): void {
    if (document.visibilityState === 'visible') void loadUnread();
  }

  /** 停止轮询 */
  function stopPolling(): void {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }

    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  /** 登出时清空（与其它 store 一致） */
  function reset(): void {
    stopPolling();
    items.value = [];
    total.value = 0;
    unread.value = 0;
    summary.value = null;
    filter.value = 'all';
    page.value = 1;
  }

  return {
    items,
    total,
    filter,
    loading,
    loadingMore,
    unread,
    summary,
    hasMore,
    loadUnread,
    loadList,
    loadSummary,
    setFilter,
    loadMore,
    refresh,
    markRead,
    markReadRemote,
    markAllRead,
    remove,
    clearAll,
    startPolling,
    stopPolling,
    reset,
  };
});
