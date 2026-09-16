import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { buildSortPatches } from '@workbench/core';
import {
  type CreateTodoInput,
  type Paginated,
  type Todo,
  type TodoDetail,
  type TodoStats,
  type ToggleTodoResult,
  type UpdateTodoInput,
} from '@workbench/shared';
import { api } from '../api/client';

/** 列表筛选维度（与后端 `TodoListQuery.filter` 一一对应） */
export type TodoFilter = 'all' | 'today' | 'overdue' | 'important' | 'doing' | 'done';

/** 标签字典的条目类型（取自统计接口的标签云） */
export type TagCloudItem = TodoStats['tagCloud'][number];

/** 单页条数：个人待办量级下，一页足够，不做无限滚动 */
const PAGE_SIZE = 50;

/**
 * 待办前端状态。
 *
 * 与服务端职责划分：
 * - **服务端**负责筛选与排序（SQL 更擅长，也避免前端全量拉取）；
 * - **前端**只负责展示与交互，因此这里缓存的是「当前筛选条件下的结果」，
 *   而不是全量数据 —— 后者会与筛选条件产生两套真相。
 */
export const useTodosStore = defineStore('todos', () => {
  /** 当前页待办 */
  const list = ref<Todo[]>([]);

  /**
   * 已加载的子任务（按父任务 id）。
   *
   * 做成**缓存**而不是「展开时现拉、收起就丢」：收起再展开是高频操作
   * （只是想看一眼），每次都发一次请求没有必要。写操作（增删改）之后
   * 会重新拉取那一个父任务，因此不存在读到过期数据的问题。
   */
  const subtasks = ref<Record<string, Todo[]>>({});

  /** 当前展开的父任务 id（同时只展开一个） */
  const expandedId = ref<string | null>(null);

  /** 正在加载子任务的父任务 id（用于显示加载态） */
  const loadingSubtasks = ref<string | null>(null);
  /** 符合条件的总数（可能大于 list.length，因为分页） */
  const total = ref(0);
  /** 统计（进度、计数、标签云） */
  const stats = ref<TodoStats | null>(null);

  /** 加载中 */
  const loading = ref(false);
  /** 最近一次失败原因（界面用 toast 展示，不阻断列表） */
  const error = ref<string | null>(null);

  /** 当前筛选维度 */
  const filter = ref<TodoFilter>('all');
  /** 关键词 */
  const keyword = ref('');
  /** 当前激活的标签筛选 */
  const activeTagId = ref<string | null>(null);

  /**
   * 标签 id → 标签（含颜色与用量）。
   *
   * 值类型直接取 `TodoStats['tagCloud']` 的元素类型，而不是 `TagWithUsage`：
   * 后者把 color 收窄成了枚举，而统计接口返回的是 `string | null`
   * （标签色是宽松字段，将来加色不该被前端类型卡住）。
   */
  const tagMap = computed(() => {
    const map = new Map<string, TagCloudItem>();
    for (const tag of stats.value?.tagCloud ?? []) map.set(tag.id, tag);
    return map;
  });

  /** 筛选胶囊选项（带计数，对应设计稿的「全部 12 / 今天 3」） */
  const filterOptions = computed(() => {
    const counts = stats.value?.counts;
    return [
      { value: 'all', label: `全部${counts ? ` ${total.value}` : ''}` },
      { value: 'today', label: `今天${counts ? ` ${counts.today}` : ''}` },
      { value: 'overdue', label: `逾期${counts ? ` ${counts.overdue}` : ''}` },
      { value: 'important', label: '重要' },
      { value: 'doing', label: `进行中${counts ? ` ${counts.doing}` : ''}` },
      { value: 'done', label: `已完成${counts ? ` ${counts.done}` : ''}` },
    ];
  });

  /** 是否有激活的筛选条件（决定是否显示「清空筛选」） */
  const hasActiveFilters = computed(
    () => filter.value !== 'all' || keyword.value !== '' || activeTagId.value !== null,
  );

  /**
   * 拉取列表。
   *
   * @param append 是否追加（分页用）；默认覆盖
   */
  async function fetchList(append = false): Promise<void> {
    loading.value = true;
    error.value = null;

    try {
      const result = await api.get<Paginated<Todo>>('/todos', {
        filter: filter.value,
        page: append ? Math.floor(list.value.length / PAGE_SIZE) + 1 : 1,
        pageSize: PAGE_SIZE,
        ...(keyword.value ? { q: keyword.value } : {}),
        ...(activeTagId.value ? { tagIds: activeTagId.value } : {}),
      });

      list.value = append ? [...list.value, ...result.list] : result.list;
      total.value = result.total;
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载待办失败';
      if (!append) list.value = [];
    } finally {
      loading.value = false;
    }
  }

  /* ==================== 子任务 ==================== */

  /**
   * 展开 / 收起某个父任务的子任务。
   *
   * 同时只展开一个：列表里同时展开好几行会把页面拉得很长，
   * 而用户在同一时刻只关心一条任务的细节。
   *
   * @param parentId 父任务 id
   */
  async function toggleExpand(parentId: string): Promise<void> {
    if (expandedId.value === parentId) {
      expandedId.value = null;
      return;
    }

    expandedId.value = parentId;
    await loadSubtasks(parentId);
  }

  /**
   * 拉取某个父任务的子任务。
   *
   * @param parentId 父任务 id
   */
  async function loadSubtasks(parentId: string): Promise<void> {
    loadingSubtasks.value = parentId;

    try {
      const detail = await api.get<TodoDetail>(`/todos/${parentId}`);
      subtasks.value = { ...subtasks.value, [parentId]: detail.subtasks };
      syncParentProgress(parentId);
    } catch (err) {
      error.value = err instanceof Error ? err.message : '加载子任务失败';
    } finally {
      loadingSubtasks.value = null;
    }
  }

  /**
   * 用本地的子任务数组刷新父任务行的进度。
   *
   * ⚠️ 不能重新拉整个列表：那会丢掉滚动位置、也让一次勾选变成一次全量请求。
   * 而进度**就是**本地这个数组的两个计数，算出来与服务端必然一致。
   *
   * @param parentId 父任务 id
   */
  function syncParentProgress(parentId: string): void {
    const children = subtasks.value[parentId];
    if (!children) return;

    const index = list.value.findIndex((todo) => todo.id === parentId);
    const current = list.value[index];
    if (index < 0 || !current) return;

    list.value[index] = {
      ...current,
      subtaskTotal: children.length,
      subtaskDone: children.filter((child) => child.status === 'done').length,
    };
  }

  /**
   * 添加子任务。
   *
   * @param parentId 父任务 id
   * @param title 标题
   * @throws Error 创建失败
   */
  async function addSubtask(parentId: string, title: string): Promise<void> {
    await api.post<Todo>('/todos', { title, parentId });
    await loadSubtasks(parentId);
  }

  /**
   * 勾选 / 取消勾选一个子任务。
   *
   * @param parentId 父任务 id
   * @param subtaskId 子任务 id
   * @returns 服务端的提示（如「还有 N 个子任务未完成」）
   */
  async function toggleSubtask(parentId: string, subtaskId: string): Promise<string | null> {
    const result = await api.post<ToggleTodoResult>(`/todos/${subtaskId}/toggle`);

    const children = subtasks.value[parentId] ?? [];
    subtasks.value = {
      ...subtasks.value,
      [parentId]: children.map((child) => (child.id === subtaskId ? result.todo : child)),
    };
    syncParentProgress(parentId);

    return result.warning;
  }

  /**
   * 删除一个子任务。
   *
   * @param parentId 父任务 id
   * @param subtaskId 子任务 id
   */
  async function removeSubtask(parentId: string, subtaskId: string): Promise<void> {
    await api.delete(`/todos/${subtaskId}`);

    const children = subtasks.value[parentId] ?? [];
    subtasks.value = {
      ...subtasks.value,
      [parentId]: children.filter((child) => child.id !== subtaskId),
    };
    syncParentProgress(parentId);
  }

  /**
   * 提交一次拖拽排序。
   *
   * ## 两条必须在本地同步的东西
   *
   * 1. **列表顺序**：乐观更新，否则要等一个往返才看到结果，拖完闪一下很别扭。
   * 2. **每条的 `sortOrder`**：★ 这条容易漏。下一次拖拽是拿**列表里的
   *    `sortOrder`** 去算补丁的（见 `buildSortPatches`），不同步的话
   *    第二次拖拽会基于过期值计算，于是「拖第二下的时候顺序会跳」。
   *
   * ## 失败时重新拉取而不是回滚到旧数组
   *
   * 记住旧数组再还原看起来更省一次请求，但「旧数组」在并发下未必
   * 还是真相（另一个标签页可能改过）。重新拉取拿到的是**服务端的真实顺序**，
   * 而这种时候正确比省一次请求重要。
   *
   * @param orderedIds 拖拽后的完整 id 顺序（即当前可见的那一批）
   * @throws Error 提交失败
   */
  async function reorder(orderedIds: string[]): Promise<void> {
    const visible = list.value.map((todo) => ({ id: todo.id, sortOrder: todo.sortOrder }));
    const patches = buildSortPatches(visible, orderedIds);

    const byId = new Map(list.value.map((todo) => [todo.id, todo]));
    const sortById = new Map(patches.map((patch) => [patch.id, patch.sortOrder]));

    // 乐观更新：顺序 + sortOrder 一起改
    list.value = orderedIds
      .map((id) => {
        const todo = byId.get(id);
        if (!todo) return null;

        return { ...todo, sortOrder: sortById.get(id) ?? todo.sortOrder };
      })
      .filter((todo): todo is Todo => todo !== null);

    try {
      await api.post('/todos/reorder', { items: patches });
    } catch (error) {
      await fetchList();
      throw error;
    }
  }

  /** 拉取统计 */
  async function fetchStats(): Promise<void> {
    try {
      stats.value = await api.get<TodoStats>('/todos/stats');
    } catch (err) {
      // 统计失败不该让列表也白屏：它是辅助信息，静默降级为「不显示」
      error.value = err instanceof Error ? err.message : '加载统计失败';
    }
  }

  /** 同时刷新列表与统计 */
  async function refresh(): Promise<void> {
    await Promise.all([fetchList(), fetchStats()]);
  }

  /**
   * 切换筛选维度。
   *
   * @param next 目标维度
   */
  async function setFilter(next: TodoFilter): Promise<void> {
    filter.value = next;
    await fetchList();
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
   * 设置标签筛选（同一个标签再点一次即取消）。
   *
   * @param tagId 标签 id；传 null 表示清除
   */
  async function setTagFilter(tagId: string | null): Promise<void> {
    activeTagId.value = activeTagId.value === tagId ? null : tagId;
    await fetchList();
  }

  /** 清空全部筛选条件 */
  async function clearFilters(): Promise<void> {
    filter.value = 'all';
    keyword.value = '';
    activeTagId.value = null;
    await fetchList();
  }

  /**
   * 新建待办。
   *
   * @param input 创建入参
   * @returns 新建的待办
   */
  async function create(input: CreateTodoInput): Promise<Todo> {
    const created = await api.post<Todo>('/todos', input);
    await refresh();
    return created;
  }

  /**
   * 更新待办。
   *
   * @param id 待办 id
   * @param input 更新入参
   * @returns 更新后的待办
   */
  async function update(id: string, input: UpdateTodoInput): Promise<Todo> {
    const updated = await api.patch<Todo>(`/todos/${id}`, input);
    replaceLocal(updated);
    // 计数会随状态变化，必须重算
    await fetchStats();
    return updated;
  }

  /**
   * 切换完成态。
   *
   * 先用服务端返回的对象**就地替换**（列表不闪烁、滚动位置不丢失），
   * 再补一次列表请求 —— 因为「已完成」这类筛选下，这一行已经不该留在列表里。
   *
   * @param id 待办 id
   * @returns 服务端给出的提示（如未完成子任务数），无则为 null
   */
  async function toggle(id: string): Promise<string | null> {
    const result = await api.post<ToggleTodoResult>(`/todos/${id}/toggle`);
    replaceLocal(result.todo);
    await fetchStats();

    if (filter.value !== 'all') await fetchList();

    return result.warning;
  }

  /**
   * 删除待办（软删）。
   *
   * @param id 待办 id
   */
  async function remove(id: string): Promise<void> {
    await api.delete(`/todos/${id}`);
    list.value = list.value.filter((item) => item.id !== id);
    total.value = Math.max(0, total.value - 1);
    await fetchStats();
  }

  /**
   * 就地替换列表中的某一条。
   *
   * @param todo 服务端返回的最新对象
   */
  function replaceLocal(todo: Todo): void {
    const index = list.value.findIndex((item) => item.id === todo.id);
    if (index >= 0) list.value[index] = todo;
  }

  /** 退出登录时复位，避免下一个会话看到上一个的数据 */
  function reset(): void {
    subtasks.value = {};
    expandedId.value = null;
    loadingSubtasks.value = null;
    list.value = [];
    total.value = 0;
    stats.value = null;
    error.value = null;
    filter.value = 'all';
    keyword.value = '';
    activeTagId.value = null;
  }

  return {
    list,
    total,
    subtasks,
    expandedId,
    loadingSubtasks,
    stats,
    loading,
    error,
    filter,
    keyword,
    activeTagId,
    tagMap,
    filterOptions,
    hasActiveFilters,
    fetchList,
    fetchStats,
    reorder,
    toggleExpand,
    loadSubtasks,
    addSubtask,
    toggleSubtask,
    removeSubtask,
    refresh,
    setFilter,
    setKeyword,
    setTagFilter,
    clearFilters,
    create,
    update,
    toggle,
    remove,
    reset,
  };
});
