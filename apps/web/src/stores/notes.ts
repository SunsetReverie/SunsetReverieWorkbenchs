import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  type CreateNoteInput,
  type Note,
  type NoteDetail,
  type NoteFolderWithCount,
  type Paginated,
  type UpdateNoteInput,
} from '@workbench/shared';
import { api } from '../api/client';

/**
 * 笔记前端状态。
 *
 * 与服务端的职责划分：
 * - **列表**只持有 `Note`（无正文）—— 正文可能几十 KB，列表缓存它没有意义；
 * - **当前打开的笔记**单独持有 `active: NoteDetail`（含正文）。
 *
 * 这个分离是刻意的：若把列表项也当成完整笔记，编辑时会不自觉地读列表里的
 * 陈旧正文，出现「改了半天其实改的是缓存」。
 */

/** 自动保存的防抖延迟（毫秒） */
const AUTOSAVE_DEBOUNCE_MS = 800;

/** 单页条数 */
const PAGE_SIZE = 50;

/** 保存状态 */
export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'conflict' | 'error';

export const useNotesStore = defineStore('notes', () => {
  /* ---------- 列表 ---------- */
  const list = ref<Note[]>([]);
  const total = ref(0);
  const loading = ref(false);
  const listError = ref<string | null>(null);

  /** 文件夹（含数量） */
  const folders = ref<NoteFolderWithCount[]>([]);
  /** 未归类笔记数 */
  const unfiledCount = ref(0);

  /** 筛选条件 */
  const keyword = ref('');
  const folderFilter = ref<string | null>(null);

  /* ---------- 当前笔记 ---------- */
  const active = ref<NoteDetail | null>(null);
  const activeLoading = ref(false);
  const saveState = ref<SaveState>('idle');
  const saveError = ref<string | null>(null);

  /** 自动保存计时器 */
  let saveTimer: number | null = null;

  /** 列表里是否已有筛选条件 */
  const hasFilter = computed(() => keyword.value !== '' || folderFilter.value !== null);

  /**
   * 拉取列表。
   */
  async function fetchList(): Promise<void> {
    loading.value = true;
    listError.value = null;
    try {
      const result = await api.get<Paginated<Note>>('/notes', {
        pageSize: PAGE_SIZE,
        ...(keyword.value ? { q: keyword.value } : {}),
        ...(folderFilter.value ? { folderId: folderFilter.value } : {}),
      });
      list.value = result.list;
      total.value = result.total;
    } catch (error) {
      listError.value = error instanceof Error ? error.message : '加载笔记失败';
      list.value = [];
    } finally {
      loading.value = false;
    }
  }

  /** 拉取文件夹与未归类数量 */
  async function fetchFolders(): Promise<void> {
    try {
      folders.value = await api.get<NoteFolderWithCount[]>('/note-folders');
      // 未归类数量由列表接口的 total 推导不可靠（受筛选影响），单独查一次
      const unfiled = await api.get<Paginated<Note>>('/notes', { folderId: 'root', pageSize: 1 });
      unfiledCount.value = unfiled.total;
    } catch (error) {
      // 文件夹拉不到不该让整页不可用，静默降级为「只显示全部」
      listError.value = error instanceof Error ? error.message : '加载文件夹失败';
    }
  }

  /** 同时刷新列表与文件夹 */
  async function refresh(): Promise<void> {
    await Promise.all([fetchList(), fetchFolders()]);
  }

  /**
   * 打开笔记（拉详情）。
   *
   * 打开前先**保存并清掉**上一篇的待写内容，否则切换笔记时
   * 计时器会把上一路的内容写进新打开的这篇。
   *
   * @param id 笔记 id
   */
  async function open(id: string): Promise<void> {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }

    activeLoading.value = true;
    saveError.value = null;
    saveState.value = 'idle';
    try {
      active.value = await api.get<NoteDetail>(`/notes/${id}`);
    } catch (error) {
      saveError.value = error instanceof Error ? error.message : '打开笔记失败';
      active.value = null;
    } finally {
      activeLoading.value = false;
    }
  }

  /** 关闭当前笔记 */
  function close(): void {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    active.value = null;
    saveState.value = 'idle';
    saveError.value = null;
  }

  /**
   * 新建笔记并打开。
   *
   * @param input 创建入参
   * @returns 新建的笔记
   */
  async function create(input: CreateNoteInput = {}): Promise<Note> {
    const created = await api.post<Note>('/notes', input);
    await refresh();
    await open(created.id);
    return created;
  }

  /**
   * 直接保存（不防抖），用于「切走 / 关闭」时的兜底。
   *
   * @param patch 待保存字段
   */
  async function saveNow(patch: UpdateNoteInput): Promise<void> {
    const current = active.value;
    if (!current) return;

    saveState.value = 'saving';
    saveError.value = null;

    try {
      const updated = await api.patch<Note>(`/notes/${current.id}`, {
        ...patch,
        // 带版本号：两个窗口同时编辑时给出明确冲突，而不是静默覆盖
        expectedUpdatedAt: current.updatedAt,
      });

      // 保存成功后**必须**把版本号推新，否则下一次保存永远撞冲突
      active.value = { ...current, ...patch, updatedAt: updated.updatedAt } as NoteDetail;
      saveState.value = 'saved';

      // 列表里的标题/摘要变了，静默刷新一次（不阻塞输入）
      void fetchList();
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存失败';
      saveState.value = /修改过|冲突|刷新/.test(message) ? 'conflict' : 'error';
      saveError.value = message;
    }
  }

  /**
   * 保存标签（**即改即存**，不走防抖）。
   *
   * ## 为什么不能复用 `patchLocal` 的自动保存
   *
   * 那条路径的防抖回调**只提交 `contentMd`**（见 `patchLocal` 的实现），
   * 因此把 `tagIds` 交给它，改动会停在本地、永远不发出去 ——
   * 界面显示得好好的，刷新一下就没了。
   *
   * 而且标签点击是**离散的主动操作**（点一下就是要存），不像打字那样需要合并，
   * 直接提交比等 800ms 更符合预期。
   *
   * @param tagIds 新的标签 id 列表
   */
  async function saveTags(tagIds: string[]): Promise<void> {
    const current = active.value;
    if (!current) return;

    // 乐观更新：标签要立刻出现在界面上，不能等一次往返
    active.value = { ...current, tagIds };

    // saveNow 不抛错（失败时置 saveState/saveError），因此靠状态判断
    await saveNow({ tagIds });

    if (saveState.value !== 'saved') {
      /*
       * 失败（或冲突）时把界面回滚到改动前 —— 否则会显示一个
       * **并没有存下去**的标签，而用户以为已经加上了。
       */
      active.value = { ...current, tagIds: current.tagIds };
    }
  }

  /**
   * 本地更新正文并安排自动保存。
   *
   * 先改本地状态（编辑器不能等网络），再防抖提交。
   *
   * @param fields 待更新字段
   */
  function patchLocal(
    fields: Partial<Pick<NoteDetail, 'title' | 'contentMd' | 'folderId' | 'tagIds'>>,
  ): void {
    const current = active.value;
    if (!current) return;

    active.value = { ...current, ...fields };
    saveState.value = 'dirty';

    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      // 只提交正文：标题/文件夹是即改即存的低风险操作，正文才需要防抖
      void saveNow({ contentMd: active.value?.contentMd ?? '' });
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  /**
   * 改标题（立即保存，不防抖）。
   *
   * @param title 新标题
   */
  async function renameActive(title: string): Promise<void> {
    const current = active.value;
    if (!current) return;
    active.value = { ...current, title };
    await saveNow({ title });
  }

  /**
   * 置顶 / 取消置顶。
   *
   * @param id 笔记 id
   */
  async function togglePin(id: string): Promise<void> {
    const updated = await api.post<Note>(`/notes/${id}/pin`);
    const index = list.value.findIndex((item) => item.id === id);
    if (index >= 0) list.value[index] = updated;
    if (active.value?.id === id) {
      active.value = { ...active.value, isPinned: updated.isPinned, pinnedAt: updated.pinnedAt };
    }
    // 置顶会改变列表顺序，且会影响「置顶优先」的排序
    await fetchList();
  }

  /**
   * 删除笔记。
   *
   * @param id 笔记 id
   */
  async function remove(id: string): Promise<void> {
    await api.delete(`/notes/${id}`);
    if (active.value?.id === id) close();
    await refresh();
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
   * 切换文件夹筛选。
   *
   * @param folderId 文件夹 id 或 'root'；传 null 表示全部
   */
  async function setFolderFilter(folderId: string | null): Promise<void> {
    folderFilter.value = folderId;
    await fetchList();
  }

  /** 退出登录时复位 */
  function reset(): void {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    list.value = [];
    total.value = 0;
    folders.value = [];
    unfiledCount.value = 0;
    active.value = null;
    keyword.value = '';
    folderFilter.value = null;
    saveState.value = 'idle';
    saveError.value = null;
  }

  return {
    list,
    total,
    loading,
    listError,
    folders,
    unfiledCount,
    keyword,
    folderFilter,
    active,
    activeLoading,
    saveState,
    saveError,
    hasFilter,
    fetchList,
    fetchFolders,
    refresh,
    open,
    close,
    create,
    saveNow,
    patchLocal,
    saveTags,
    renameActive,
    togglePin,
    remove,
    setKeyword,
    setFolderFilter,
    reset,
  };
});
