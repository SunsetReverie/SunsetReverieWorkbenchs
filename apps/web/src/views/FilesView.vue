<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { formatBytes, formatRelativeTime } from '@workbench/core';
import {
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbInput,
  WbSkeleton,
  confirmDialog,
  notification,
  toast,
  type IconName,
} from '@workbench/ui';
import type { FileCategory, FileItem } from '@workbench/shared';
import ContainerManager, { type ContainerItem } from '../components/ContainerManager.vue';
import { useFilesStore } from '../stores/files';

const store = useFilesStore();

/* ==================== 文件夹管理 ==================== */

/** 文件夹管理面板 */
const managingFolders = ref(false);

/** 面板只认 `{ id, name, count }` */
const folderItems = computed<ContainerItem[]>(() =>
  store.folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    count: folder.fileCount,
  })),
);

/**
 * 新建文件夹。
 *
 * 回调先提示再抛出：面板靠「有没有抛错」决定是否保留输入。
 *
 * @param name 文件夹名
 */
async function onCreateFolder(name: string): Promise<void> {
  try {
    await store.createFolder(name);
    toast.success('已新建文件夹');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '新建文件夹失败');
    throw error;
  }
}

/**
 * 重命名文件夹。
 *
 * @param id 文件夹 id
 * @param name 新名字
 */
async function onRenameFolder(id: string, name: string): Promise<void> {
  try {
    await store.renameFolder(id, name);
    toast.success('已重命名');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '重命名失败');
    throw error;
  }
}

/**
 * 删除文件夹。
 *
 * @param id 文件夹 id
 */
async function onRemoveFolder(id: string): Promise<void> {
  try {
    await store.removeFolder(id);
    toast.success('已删除文件夹');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除文件夹失败');
    throw error;
  }
}

/* ==================== 本地状态 ==================== */

/** 关键词输入（防抖后交给 store） */
const keywordInput = ref('');
let keywordTimer: number | null = null;

/** 隐藏的文件选择框 */
const picker = ref<HTMLInputElement | null>(null);

/** 是否正在拖拽文件到页面上 */
const dragging = ref(false);
/** 拖拽计数：拖过子元素时会连续触发 enter/leave，用计数抵消抖动 */
let dragDepth = 0;

/** 图标加载失败的图片 id（预览图挂了就退回图标） */
const brokenThumbs = ref<Set<string>>(new Set());

/** 大类筛选 */
const CATEGORIES: Array<{ key: FileCategory | null; label: string }> = [
  { key: null, label: '全部' },
  { key: 'image', label: '图片' },
  { key: 'document', label: '文档' },
  { key: 'archive', label: '压缩包' },
  { key: 'text', label: '代码文本' },
];

/** 各大类的图标与配色 */
const CATEGORY_STYLE: Record<FileCategory, { icon: IconName; color: string }> = {
  image: { icon: 'image', color: '#7c5cff' },
  document: { icon: 'note', color: '#3b82f6' },
  archive: { icon: 'tools', color: '#f59e0b' },
  text: { icon: 'code', color: '#22c55e' },
};

/** 存储概览的堆叠条（按大类的占比） */
const storageSegments = computed(() => {
  const overview = store.overview;
  if (!overview || overview.totalBytes === 0) return [];

  return overview.byCategory
    .filter((item) => item.bytes > 0)
    .map((item) => ({
      category: item.category,
      bytes: item.bytes,
      percent: (item.bytes / overview.totalBytes) * 100,
      ...CATEGORY_STYLE[item.category],
    }));
});

/* ==================== 生命周期 ==================== */

onMounted(() => void store.refresh());

onBeforeUnmount(() => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

watch(keywordInput, (value) => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
  keywordTimer = window.setTimeout(() => void store.setKeyword(value.trim()), 300);
});

/* ==================== 上传 ==================== */

/**
 * 执行上传并汇报结果。
 *
 * @param files 待上传文件
 */
async function doUpload(files: File[]): Promise<void> {
  if (files.length === 0) return;

  try {
    const result = await store.upload(files);

    if (result.succeeded.length > 0) {
      const deduped = result.deduplicated.length;
      // 秒传要单独说一句：用户会觉得「怎么瞬间就好了」，不说清楚反而不安
      toast.success(
        deduped > 0
          ? `已上传 ${result.succeeded.length} 个文件（其中 ${deduped} 个已在库中，未重复存储）`
          : `已上传 ${result.succeeded.length} 个文件`,
      );
    }

    // 失败用通知而不是 toast：明细可能有好几行，需要停下来看清
    if (result.failed.length > 0) {
      notification.warning({
        title: `${result.failed.length} 个文件未能上传`,
        description: result.failed.map((item) => `${item.name}：${item.reason}`).join('\n'),
        duration: 0,
      });
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '上传失败');
  }
}

/**
 * 文件选择框回调。
 */
function onPicked(): void {
  const input = picker.value;
  if (!input?.files) return;
  void doUpload(Array.from(input.files));
  // 清空 value：否则连续选同一个文件不会再触发 change
  input.value = '';
}

/**
 * 拖拽进入。
 *
 * @param event 拖拽事件
 */
function onDragEnter(event: DragEvent): void {
  if (!event.dataTransfer?.types.includes('Files')) return;
  dragDepth += 1;
  dragging.value = true;
}

/** 拖拽离开 */
function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragging.value = false;
}

/**
 * 放下文件。
 *
 * @param event 拖拽事件
 */
function onDrop(event: DragEvent): void {
  dragDepth = 0;
  dragging.value = false;
  const files = Array.from(event.dataTransfer?.files ?? []);
  void doUpload(files);
}

/* ==================== 行内操作 ==================== */

/**
 * 取文件的展示图标与配色。
 *
 * @param file 文件
 * @returns 图标名与颜色
 */
function styleOf(file: FileItem): { icon: IconName; color: string } {
  const category = categoryOf(file.ext);
  return CATEGORY_STYLE[category];
}

/**
 * 按扩展名反查大类（用于图标）。
 *
 * @param ext 扩展名
 * @returns 大类
 */
function categoryOf(ext: string): FileCategory {
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'image';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz'].includes(ext)) return 'archive';
  if (
    [
      'pdf',
      'doc',
      'docx',
      'xls',
      'xlsx',
      'ppt',
      'pptx',
      'md',
      'txt',
      'csv',
      'rtf',
      'epub',
    ].includes(ext)
  ) {
    return 'document';
  }
  return 'text';
}

/**
 * 是否显示图片缩略图。
 *
 * @param file 文件
 * @returns 是否用缩略图
 */
function showThumb(file: FileItem): boolean {
  return file.previewable && file.ext !== 'pdf' && !brokenThumbs.value.has(file.id);
}

/**
 * 缩略图加载失败：记下来，退回图标。
 *
 * @param id 文件 id
 */
function onThumbError(id: string): void {
  const next = new Set(brokenThumbs.value);
  next.add(id);
  brokenThumbs.value = next;
}

/**
 * 星标切换。
 *
 * @param file 文件
 */
async function toggleStar(file: FileItem): Promise<void> {
  try {
    await store.toggleStar(file.id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '操作失败');
  }
}

/**
 * 重命名。
 *
 * @param file 文件
 */
async function rename(file: FileItem): Promise<void> {
  const dot = file.name.lastIndexOf('.');
  const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
  const ext = dot > 0 ? file.name.slice(dot) : '';

  const input = window.prompt(`重命名（扩展名 ${ext} 不可修改）`, stem);
  if (input === null || input.trim() === '' || input.trim() === stem) return;

  try {
    // 只提交主名：改扩展名会被服务端拒绝（内容与类型会脱节）
    await store.update(file.id, { name: `${input.trim()}${ext}` });
    toast.success('已重命名');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '重命名失败');
  }
}

/**
 * 删除文件。
 *
 * @param file 文件
 */
async function remove(file: FileItem): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这个文件？',
    description: `「${file.name}」会进入回收站，7 天内可以找回。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(file.id);
    toast.success('已移入回收站');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}
</script>

<template>
  <div
    class="files"
    :class="{ 'is-dragging': dragging }"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent
    @dragleave="onDragLeave"
    @drop.prevent="onDrop"
  >
    <header class="page-head">
      <div>
        <h1 class="page-title">文件管理</h1>
        <p class="page-sub">本地文件与附件 · 支持预览、星标与快速检索</p>
      </div>
      <WbButton :loading="store.uploading" @click="picker?.click()">
        <template #icon><WbIcon name="upload" :size="15" /></template>
        上传文件
      </WbButton>
      <input ref="picker" class="picker" type="file" multiple @change="onPicked" />
    </header>

    <!-- 工具栏 -->
    <div class="tools">
      <div class="tools__pills">
        <button
          v-for="item in CATEGORIES"
          :key="item.key ?? 'all'"
          class="chip"
          :class="{ 'is-active': store.categoryFilter === item.key }"
          type="button"
          @click="store.setCategory(item.key)"
        >
          {{ item.label }}
        </button>
        <button
          class="chip chip--star"
          :class="{ 'is-active': store.starredOnly }"
          type="button"
          :aria-pressed="store.starredOnly"
          @click="store.toggleStarred()"
        >
          <WbIcon name="star" :size="13" />
          星标
        </button>
      </div>

      <div class="tools__search">
        <WbInput
          v-model="keywordInput"
          icon="search"
          size="sm"
          placeholder="搜索文件名"
          aria-label="搜索文件"
          clearable
        />
      </div>
    </div>

    <div class="grid">
      <!-- 文件列表 -->
      <WbCard class="span-8" flush>
        <template #header>
          <div class="card-head">
            <div>
              <div class="card-title">
                {{ store.hasFilter ? '筛选结果' : '最近文件' }}
              </div>
              <div class="card-sub">
                共 {{ store.total }} 个文件
                <template v-if="store.overview">
                  · {{ formatBytes(store.overview.totalBytes) }}
                </template>
              </div>
            </div>
          </div>
        </template>

        <div v-if="store.loading && store.list.length === 0" class="skeletons">
          <WbSkeleton v-for="index in 6" :key="index" variant="rect" width="100%" :height="56" />
        </div>

        <WbEmpty
          v-else-if="store.list.length === 0"
          icon="upload"
          :title="store.hasFilter ? '没有符合条件的文件' : '还没有上传任何文件'"
          :description="
            store.hasFilter
              ? '换个分类或清空搜索词再看看。'
              : '把文件拖到页面上任意位置即可上传，单文件最大 200 MB。'
          "
        >
          <WbButton size="sm" @click="picker?.click()">选择文件</WbButton>
        </WbEmpty>

        <div v-else class="file-list">
          <div v-for="file in store.list" :key="file.id" class="file-row">
            <span class="file-ico" :style="{ color: styleOf(file).color }">
              <img
                v-if="showThumb(file)"
                :src="store.rawUrl(file.id, true)"
                alt=""
                loading="lazy"
                @error="onThumbError(file.id)"
              />
              <WbIcon v-else :name="styleOf(file).icon" :size="19" />
            </span>

            <div class="file-main">
              <div class="file-name">
                {{ file.name }}
                <button
                  v-if="file.isStarred"
                  class="file-star"
                  type="button"
                  aria-label="取消星标"
                  @click="toggleStar(file)"
                >
                  <WbIcon name="star" :size="12" />
                </button>
              </div>
              <div class="file-sub">
                {{ file.ext.toUpperCase() }}
                <template v-if="file.width && file.height">
                  · {{ file.width }}×{{ file.height }}
                </template>
                <template v-if="file.mime.startsWith('image/') === false">
                  · {{ file.mime }}
                </template>
              </div>
            </div>

            <span class="file-size">{{ formatBytes(file.size) }}</span>
            <span class="file-date">{{ formatRelativeTime(file.createdAt) }}</span>

            <div class="file-acts">
              <a
                class="icon-act"
                :href="store.rawUrl(file.id, file.previewable)"
                :target="file.previewable ? '_blank' : undefined"
                :download="file.previewable ? undefined : file.name"
                :rel="file.previewable ? 'noopener noreferrer' : undefined"
                :aria-label="file.previewable ? `预览 ${file.name}` : `下载 ${file.name}`"
              >
                <!-- SVG 等不允许内联的类型只能下载，图标也相应区分 -->
                <WbIcon :name="file.previewable ? 'eye' : 'download'" :size="15" />
              </a>
              <button type="button" :aria-label="`重命名 ${file.name}`" @click="rename(file)">
                <WbIcon name="edit" :size="15" />
              </button>
              <button
                type="button"
                :aria-label="file.isStarred ? '取消星标' : '加星标'"
                :aria-pressed="file.isStarred"
                @click="toggleStar(file)"
              >
                <WbIcon name="star" :size="15" />
              </button>
              <button type="button" :aria-label="`删除 ${file.name}`" @click="remove(file)">
                <WbIcon name="trash" :size="15" />
              </button>
            </div>
          </div>
        </div>
      </WbCard>

      <!-- 右侧：存储概览 + 快捷文件夹 -->
      <div class="span-4 side">
        <WbCard>
          <template #header><div class="card-title">存储概览</div></template>

          <template v-if="store.overview">
            <div class="storage-total">
              <span class="storage-total__num">{{ formatBytes(store.overview.totalBytes) }}</span>
              <span class="storage-total__sub">{{ store.overview.fileCount }} 个文件</span>
            </div>

            <div class="storage-bar" role="img" aria-label="按类型划分的存储占用">
              <i
                v-for="segment in storageSegments"
                :key="segment.category"
                :style="{ width: `${segment.percent}%`, background: segment.color }"
                :title="`${segment.category}：${formatBytes(segment.bytes)}`"
              />
            </div>

            <ul class="storage-legend">
              <li v-for="item in store.overview.byCategory" :key="item.category">
                <span class="dot" :style="{ background: CATEGORY_STYLE[item.category].color }" />
                <span class="legend-label">
                  {{
                    CATEGORIES.find((entry) => entry.key === item.category)?.label ?? item.category
                  }}
                </span>
                <span class="legend-value">{{ formatBytes(item.bytes) }}</span>
              </li>
            </ul>

            <div class="storage-foot">
              <span>数据库 {{ formatBytes(store.overview.databaseBytes) }}</span>
              <span v-if="store.overview.trashedCount > 0">
                回收站 {{ store.overview.trashedCount }} 个
              </span>
            </div>
          </template>

          <WbSkeleton v-else variant="text" :lines="4" />
        </WbCard>

        <WbCard>
          <template #header>
            <div class="card-title">文件夹</div>
            <!-- 管理入口紧贴标题：它管的就是这一列 -->
            <button
              class="folder-manage"
              type="button"
              aria-label="管理文件夹"
              @click="managingFolders = true"
            >
              <WbIcon name="settings" :size="13" />
            </button>
          </template>
          <div class="folder-list">
            <button
              class="folder-item"
              :class="{ 'is-active': store.folderFilter === null }"
              type="button"
              @click="store.setFolder(null)"
            >
              <WbIcon name="folder" :size="15" />
              <span class="truncate">全部文件</span>
            </button>
            <button
              v-for="folder in store.folders"
              :key="folder.id"
              class="folder-item"
              :class="{ 'is-active': store.folderFilter === folder.id }"
              type="button"
              @click="store.setFolder(folder.id)"
            >
              <WbIcon :name="folder.isStarred ? 'star' : 'folder'" :size="15" />
              <span class="truncate">{{ folder.name }}</span>
              <span class="folder-count">{{ folder.fileCount }}</span>
            </button>
            <p v-if="store.folders.length === 0" class="hint">
              还没有文件夹。上传时指定的「按月归档」文件夹会自动创建子目录。
            </p>
          </div>
        </WbCard>
      </div>
    </div>

    <!-- 拖拽提示（覆盖整页） -->
    <div v-if="dragging" class="drop-mask" aria-hidden="true">
      <div class="drop-mask__card">
        <WbIcon name="upload" :size="28" />
        <span>松开即可上传</span>
      </div>
    </div>

    <ContainerManager
      v-model="managingFolders"
      title="管理文件夹"
      container="文件夹"
      noun="文件"
      orphan-label="未归档"
      placeholder="新文件夹名称"
      :items="folderItems"
      :on-create="onCreateFolder"
      :on-rename="onRenameFolder"
      :on-remove="onRemoveFolder"
    />
  </div>
</template>

<style scoped lang="less">
.files {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

/* 隐藏原生选择框：外观由 WbButton 承担 */
.picker {
  display: none;
}

.tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  flex-wrap: wrap;
}

.tools__pills {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.tools__search {
  width: 220px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;

  height: 28px;
  padding: 0 11px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.chip.is-active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

/* ---- 列表 ---- */
.grid {
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  gap: var(--wb-content-gap);
}

.span-8 {
  grid-column: span 8;
}

.span-4 {
  grid-column: span 4;
}

.side {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
}

.card-title {
  font-size: 14px;
  font-weight: 600;
}

.card-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
}

.file-list {
  display: flex;
  flex-direction: column;
}

.file-row {
  display: flex;
  align-items: center;
  gap: 13px;

  padding: 10px 14px;
  border-radius: @radius-md;

  transition: background @dur-fast @ease-out;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
  }

  /* 悬停或键盘聚焦时显示操作按钮，常态保持列表干净 */
  &:hover .file-acts,
  &:focus-within .file-acts {
    opacity: 1;
  }
}

.file-ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 38px;
  height: 38px;
  border-radius: 11px;
  overflow: hidden;

  background: color-mix(in srgb, currentcolor 12%, transparent);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.file-main {
  flex: 1;
  min-width: 0;
}

.file-name {
  display: flex;
  align-items: center;
  gap: 5px;

  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-1);

  .truncate();
}

.file-star {
  display: grid;
  place-items: center;
  flex: none;
  color: var(--wb-color-warning);

  .focus-ring();
}

.file-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);

  .truncate();
}

.file-size {
  flex: none;
  width: 76px;
  font-size: 12px;
  text-align: right;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
}

.file-date {
  flex: none;
  width: 68px;
  font-size: 11.5px;
  text-align: right;
  color: var(--wb-color-text-3);
}

.file-acts {
  display: flex;
  gap: 2px;
  flex: none;

  opacity: 0;
  transition: opacity @dur-fast @ease-out;

  a,
  button {
    display: grid;
    place-items: center;

    width: 26px;
    height: 26px;
    border-radius: 8px;

    color: var(--wb-color-text-3);

    .focus-ring();

    &:hover {
      color: var(--wb-color-text-1);
      background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
    }
  }
}

/* ---- 存储概览 ---- */
.storage-total {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.storage-total__num {
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.storage-total__sub {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.storage-bar {
  display: flex;
  gap: 2px;

  height: 10px;
  margin-top: 14px;
  border-radius: @radius-pill;
  overflow: hidden;

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  i {
    height: 100%;
    transition: width @dur-slow @ease-out;
  }
}

.storage-legend {
  display: flex;
  flex-direction: column;
  gap: 7px;

  margin-top: 14px;

  li {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
  }
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}

.legend-label {
  color: var(--wb-color-text-2);
}

.legend-value {
  margin-left: auto;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.storage-foot {
  display: flex;
  justify-content: space-between;
  gap: @space-2;

  margin-top: 14px;
  padding-top: 11px;
  border-top: 1px solid var(--wb-glass-border-soft);

  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/* ---- 文件夹 ---- */
/* 卡片头右上角的管理入口：图标按钮，弱化到与标题同一层级 */
.folder-manage {
  display: inline-flex;
  align-items: center;
  justify-content: center;

  width: 22px;
  height: 22px;
  border-radius: @radius-sm;

  color: var(--wb-color-text-3);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.folder-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.folder-item {
  display: flex;
  align-items: center;
  gap: 9px;

  height: 34px;
  padding: 0 10px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-2);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  }
}

.folder-item.is-active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.folder-count {
  margin-left: auto;
  font-size: 11px;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.truncate {
  .truncate();
}

.hint {
  margin-top: 6px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

/* ---- 拖拽遮罩 ---- */
.drop-mask {
  position: fixed;
  inset: 0;
  z-index: @z-modal;

  display: grid;
  place-items: center;

  background: color-mix(in srgb, var(--wb-color-surface-solid) 55%, transparent);
  backdrop-filter: blur(6px);
  /* 遮罩不能吃掉拖拽事件，否则 drop 永远不会触发 */
  pointer-events: none;
}

.drop-mask__card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;

  padding: 30px 44px;
  border-radius: @radius-lg;

  font-size: 14px;
  font-weight: 600;
  color: var(--wb-color-text-1);

  background: var(--wb-glass-hi);
  border: 1.5px dashed var(--wb-glass-border);
}

/* ---- 窄屏 ---- */
.only-bp(xs, {
  .span-8,
  .span-4 {
    grid-column: span 12;
  }

  .tools__search {
    width: 100%;
  }

  .file-size {
    width: 62px;
  }

  /* 窄屏没有 hover，操作按钮必须常显 */
  .file-acts {
    opacity: 1;
  }

  .file-date {
    display: none;
  }
});
</style>
