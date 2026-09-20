import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  type FileFolder,
  type FileItem,
  type FileListQuery,
  type Paginated,
  type StorageOverview,
  type TrashEmptyResult,
  type TrashedFile,
  type UpdateFileInput,
  type UploadResult,
} from '@workbench/shared';
import { api, apiUrl } from '../api/client';

/**
 * 文件前端状态。
 *
 * 与前几个模块的差别：文件有**二进制内容**，因此多两件事：
 * - 上传是 multipart（走独立的 `upload` 方法，不经过 JSON 客户端）；
 * - 预览要给浏览器一个可直接访问的 URL（`rawUrl`），而不是把字节读进内存。
 */

/** 单页条数 */
const PAGE_SIZE = 60;

export const useFilesStore = defineStore('files', () => {
  const list = ref<FileItem[]>([]);
  const total = ref(0);
  const loading = ref(false);
  const listError = ref<string | null>(null);

  const folders = ref<FileFolder[]>([]);
  const overview = ref<StorageOverview | null>(null);

  /** 筛选条件 */
  const keyword = ref('');
  const categoryFilter = ref<string | null>(null);
  const folderFilter = ref<string | null>(null);
  const starredOnly = ref(false);

  /** 是否正在上传 */
  const uploading = ref(false);

  /** 是否处于筛选中 */
  const hasFilter = computed(
    () =>
      keyword.value !== '' ||
      categoryFilter.value !== null ||
      folderFilter.value !== null ||
      starredOnly.value,
  );

  /**
   * 拉取文件列表。
   */
  async function fetchList(): Promise<void> {
    loading.value = true;
    listError.value = null;
    try {
      const query: Partial<FileListQuery> = { pageSize: PAGE_SIZE };
      if (keyword.value) query.q = keyword.value;
      if (categoryFilter.value) query.category = categoryFilter.value as FileListQuery['category'];
      if (folderFilter.value) query.folderId = folderFilter.value;
      if (starredOnly.value) query.starred = true;

      const result = await api.get<Paginated<FileItem>>('/files', query as Record<string, unknown>);
      list.value = result.list;
      total.value = result.total;
    } catch (error) {
      listError.value = error instanceof Error ? error.message : '加载文件失败';
      list.value = [];
    } finally {
      loading.value = false;
    }
  }

  /** 拉取文件夹与存储概览 */
  async function fetchSideData(): Promise<void> {
    try {
      const [folderList, storage] = await Promise.all([
        api.get<FileFolder[]>('/file-folders'),
        api.get<StorageOverview>('/files/storage-overview'),
      ]);
      folders.value = folderList;
      overview.value = storage;
    } catch (error) {
      listError.value = error instanceof Error ? error.message : '加载存储信息失败';
    }
  }

  /** 同时刷新列表与侧栏数据 */
  async function refresh(): Promise<void> {
    await Promise.all([fetchList(), fetchSideData()]);
  }

  /**
   * 上传文件。
   *
   * ⚠️ 刻意**不用** `api.post`：那条路径会设 `Content-Type: application/json`
   * 并 `JSON.stringify` 请求体，二进制会当场被毁掉。
   * 这里直接交给浏览器构造 multipart（`FormData` 会自动带上 boundary，
   * 手写 Content-Type 反而会因为缺 boundary 而失败）。
   *
   * @param files 待上传文件
   * @returns 上传结果（含失败明细）
   */
  async function upload(files: File[]): Promise<UploadResult> {
    uploading.value = true;
    try {
      const form = new FormData();
      // 字段名与接口约定一致；同一个字段重复 append 即为多文件
      for (const file of files) form.append('files', file, file.name);

      const suffix = folderFilter.value
        ? `?folderId=${encodeURIComponent(folderFilter.value)}`
        : '';
      const result = await api.postForm<UploadResult>(`/files${suffix}`, form);

      await refresh();
      return result;
    } finally {
      uploading.value = false;
    }
  }

  /**
   * 更新文件。
   *
   * @param id 文件 id
   * @param patch 待更新字段
   */
  async function update(id: string, patch: UpdateFileInput): Promise<void> {
    const updated = await api.patch<FileItem>(`/files/${id}`, patch);
    const index = list.value.findIndex((item) => item.id === updated.id);
    if (index >= 0) list.value[index] = updated;
    await fetchSideData();
  }

  /**
   * 星标切换。
   *
   * @param id 文件 id
   */
  async function toggleStar(id: string): Promise<void> {
    const updated = await api.post<FileItem>(`/files/${id}/star`);
    const index = list.value.findIndex((item) => item.id === updated.id);
    if (index >= 0) list.value[index] = updated;
  }

  /**
   * 删除文件（回收站，保留 7 天）。
   *
   * @param id 文件 id
   */
  async function remove(id: string): Promise<void> {
    await api.delete(`/files/${id}`);
    await refresh();
  }

  /* ==================== 回收站 ==================== */

  /** 回收站列表（按删除时间倒序） */
  const trash = ref<TrashedFile[]>([]);
  /** 回收站中的文件总数 */
  const trashTotal = ref(0);
  /** 是否正在拉取回收站 */
  const trashLoading = ref(false);

  /**
   * 拉取回收站列表。
   *
   * 单页取到接口上限 100 条：回收站是「待清理」的暂存区，
   * 正常不会堆积太多；真超过时以 `trashTotal` 提示总数，
   * 超龄的本来就该交给 `pnpm gc:files`，而不是让人在界面里翻页。
   */
  async function fetchTrash(): Promise<void> {
    trashLoading.value = true;
    try {
      const result = await api.get<Paginated<TrashedFile>>('/files/trash', { pageSize: 100 });
      trash.value = result.list;
      trashTotal.value = result.total;
    } catch (error) {
      listError.value = error instanceof Error ? error.message : '加载回收站失败';
    } finally {
      trashLoading.value = false;
    }
  }

  /**
   * 从回收站恢复文件。
   *
   * 恢复后主列表、侧栏统计与回收站都要刷新：
   * 文件可能带着原文件夹回来，文件夹的计数会变。
   *
   * @param id 文件 id
   */
  async function restoreFromTrash(id: string): Promise<void> {
    await api.post<FileItem>(`/files/${id}/restore`);
    await Promise.all([fetchTrash(), refresh()]);
  }

  /**
   * 彻底删除回收站中的单个文件（不可恢复）。
   *
   * @param id 文件 id
   */
  async function purgeFromTrash(id: string): Promise<void> {
    await api.delete(`/files/${id}/purge`);
    await Promise.all([fetchTrash(), fetchSideData()]);
  }

  /**
   * 清空回收站。
   *
   * @returns 删除数量与释放的字节数（供提示文案使用）
   */
  async function emptyTrash(): Promise<TrashEmptyResult> {
    const result = await api.post<TrashEmptyResult>('/files/trash/empty');
    await Promise.all([fetchTrash(), fetchSideData()]);
    return result;
  }

  /**
   * 构造可预览的地址。
   *
   * 地址经 `apiUrl()` 解析：浏览器下是同源相对路径（自动带上会话 Cookie），
   * 桌面端远程模式下会补上远程后台的 origin。
   * 因此不需要（也不应该）把文件读成 blob 再拼 URL。
   *
   * @param id 文件 id
   * @param inline 是否内联预览（服务端会对不允许的类型强制降级为下载）
   * @returns 可直接用于 img/a 的地址
   */
  function rawUrl(id: string, inline = false): string {
    return apiUrl(`/files/${id}/raw?disposition=${inline ? 'inline' : 'attachment'}`);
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
   * 切换大类筛选。
   *
   * @param category 大类；null 表示全部
   */
  async function setCategory(category: string | null): Promise<void> {
    categoryFilter.value = category;
    await fetchList();
  }

  /**
   * 切换文件夹筛选。
   *
   * @param folderId 文件夹 id；null 表示全部
   */
  async function setFolder(folderId: string | null): Promise<void> {
    folderFilter.value = folderId;
    await fetchList();
  }

  /**
   * 新建文件夹。
   *
   * 建的是**顶层**文件夹（不带 `parentId`）：当前侧栏是平铺列表，
   * 界面上没有任何地方能表达嵌套，建一个看不见的层级只会让人困惑。
   *
   * @param name 文件夹名
   * @throws ApiError 同级下已有同名文件夹（判重忽略大小写）
   */
  async function createFolder(name: string): Promise<void> {
    await api.post<FileFolder>('/file-folders', { name });
    await fetchSideData();
  }

  /**
   * 重命名文件夹。
   *
   * @param id 文件夹 id
   * @param name 新名字
   * @throws ApiError 同级下重名
   */
  async function renameFolder(id: string, name: string): Promise<void> {
    await api.patch<FileFolder>(`/file-folders/${id}`, { name });
    await fetchSideData();
  }

  /**
   * 删除文件夹。
   *
   * ★ 与收藏分类同理：被删的正好是当前筛选的文件夹时必须复位筛选，
   * 否则列表会因为一个不存在的 id 而空白，且侧栏没有任何高亮项。
   *
   * 服务端只解除关联（外键 `onDelete: 'set null'`），文件本身不会删，
   * 因此列表也要刷新：那些文件现在归入未归档。
   *
   * @param id 文件夹 id
   */
  async function removeFolder(id: string): Promise<void> {
    await api.delete(`/file-folders/${id}`);

    if (folderFilter.value === id) folderFilter.value = null;

    await refresh();
  }

  /** 切换「只看星标」 */
  async function toggleStarred(): Promise<void> {
    starredOnly.value = !starredOnly.value;
    await fetchList();
  }

  /** 退出登录时复位 */
  function reset(): void {
    list.value = [];
    total.value = 0;
    folders.value = [];
    overview.value = null;
    keyword.value = '';
    categoryFilter.value = null;
    folderFilter.value = null;
    starredOnly.value = false;
    trash.value = [];
    trashTotal.value = 0;
    listError.value = null;
  }

  return {
    list,
    total,
    loading,
    listError,
    folders,
    overview,
    keyword,
    categoryFilter,
    folderFilter,
    starredOnly,
    uploading,
    hasFilter,
    refresh,
    upload,
    update,
    toggleStar,
    remove,
    trash,
    trashTotal,
    trashLoading,
    fetchTrash,
    restoreFromTrash,
    purgeFromTrash,
    emptyTrash,
    rawUrl,
    setKeyword,
    setCategory,
    setFolder,
    createFolder,
    renameFolder,
    removeFolder,
    toggleStarred,
    reset,
  };
});
