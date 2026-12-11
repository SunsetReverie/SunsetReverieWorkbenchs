<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { formatBytes, formatRelativeTime } from '@workbench/core';
import {
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbInput,
  WbSkeleton,
  WbTooltip,
  confirmDialog,
  notification,
  toast,
} from '@workbench/ui';
import type { FileCategory, FileItem } from '@workbench/shared';
import ContainerManager, { type ContainerItem } from '../components/ContainerManager.vue';
import FilesTrashDialog from '../components/FilesTrashDialog.vue';
import { useFilesStore } from '../stores/files';

const store = useFilesStore();
const route = useRoute();

/* ==================== 文件夹管理 ==================== */

/** 文件夹管理面板 */
const managingFolders = ref(false);

/** 回收站弹层 */
const trashOpen = ref(false);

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

/** 视图模式：list 行式列表 / grid 宫格 */
type ViewMode = 'list' | 'grid';

/** 视图模式的 localStorage 键（刷新后记住用户偏好） */
const VIEW_MODE_KEY = 'files.viewMode';

/**
 * 读取初始视图模式。
 *
 * @returns 上次记忆的模式；无记忆或值非法时回退列表
 */
function initialViewMode(): ViewMode {
  return localStorage.getItem(VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list';
}

/** 当前视图模式（记忆在 localStorage） */
const viewMode = ref<ViewMode>(initialViewMode());

/**
 * 切换视图模式并持久化。
 *
 * @param mode 目标模式
 */
function setViewMode(mode: ViewMode): void {
  viewMode.value = mode;
  localStorage.setItem(VIEW_MODE_KEY, mode);
}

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

/** 大类筛选（label 引用 CATEGORY_STYLE，避免两处中文名漂移） */
const CATEGORIES: Array<{ key: FileCategory | null; label: string }> = [
  { key: null, label: '全部' },
  { key: 'image', label: '图片' },
  { key: 'document', label: '文档' },
  { key: 'archive', label: '压缩包' },
  { key: 'text', label: '代码文本' },
];

/**
 * 各大类的展示信息：中文名与代表色渐变（对齐设计稿的 tile 与图例配色）。
 * tile 上显示扩展名首字母，渐变按大类区分 —— 扫一眼就能分清文件类型。
 */
const CATEGORY_STYLE: Record<FileCategory, { label: string; gradient: string }> = {
  image: { label: '图片', gradient: 'linear-gradient(135deg, #ff7ab8, #ec4899)' },
  document: { label: '文档', gradient: 'linear-gradient(135deg, #6d8bff, #5b6cff)' },
  archive: { label: '压缩包', gradient: 'linear-gradient(135deg, #fbbf24, #f59e0b)' },
  text: { label: '代码文本', gradient: 'linear-gradient(135deg, #2dd4bf, #0d9488)' },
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

onMounted(() => {
  // 命令面板点开文件结果时会带 ?q=，这里接住它做真实预筛
  const q = typeof route.query.q === 'string' ? route.query.q.trim() : '';
  if (q) keywordInput.value = q;
  void store.refresh();
});

onBeforeUnmount(() => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

watch(keywordInput, (value) => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
  keywordTimer = window.setTimeout(() => void store.setKeyword(value.trim()), 300);
});

// 从命令面板再次点进另一条结果时，同步新的预筛词
watch(
  () => route.query.q,
  (value) => {
    keywordInput.value = typeof value === 'string' ? value.trim() : '';
  },
);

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
 * 拖拽悬停：仅文件拖拽阻止默认行为（否则浏览器会直接打开文件）。
 * 页面内拖动图片/文字时不拦截，保留浏览器原生拖放能力，也避免误触上传。
 *
 * @param event 拖拽事件
 */
function onDragOver(event: DragEvent): void {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
}

/**
 * 放下文件：只有真带文件时才接管（preventDefault + 上传），
 * 页面内拖动缩略图等非文件拖拽直接放行给浏览器默认行为。
 *
 * @param event 拖拽事件
 */
function onDrop(event: DragEvent): void {
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length === 0) return;
  event.preventDefault();
  dragDepth = 0;
  dragging.value = false;
  void doUpload(files);
}

/* ==================== 行内操作 ==================== */

/**
 * 取文件的展示信息：类别中文名、渐变、tile 字母。
 *
 * @param file 文件
 * @returns 展示信息
 */
function styleOf(file: FileItem): { label: string; gradient: string; letter: string } {
  const category = categoryOf(file.ext);
  return {
    label: CATEGORY_STYLE[category].label,
    gradient: CATEGORY_STYLE[category].gradient,
    letter: (file.ext[0] ?? 'F').toUpperCase(),
  };
}

/**
 * 文件行的描述行：「图片 · PNG · 1512×960」。
 * 设计稿的 sub 是「类型 · 语义信息」—— 裸 mime 这类技术字段太吵，不展示。
 *
 * @param file 文件
 * @returns 描述文案
 */
function subOf(file: FileItem): string {
  const parts = [styleOf(file).label, file.ext.toUpperCase()];
  if (file.width && file.height) parts.push(`${file.width}×${file.height}`);
  return parts.join(' · ');
}

/**
 * 星标快捷卡的数据：从当前列表取样（前 4 条）。
 * 列表被筛选时未必覆盖全部星标 —— 这张卡定位是「快捷入口」，
 * 完整星标列表走「全部 →」触发的星标筛选。
 */
const starredPreview = computed(() => store.list.filter((file) => file.isStarred).slice(0, 4));

/** 跳到星标视图：清掉其他筛选，只看星标 */
async function showStarredAll(): Promise<void> {
  if (store.categoryFilter !== null) await store.setCategory(null);
  if (store.folderFilter !== null) await store.setFolder(null);
  if (!store.starredOnly) await store.toggleStarred();
}

/** 文件夹 tile 的渐变（按 id 散列取类别渐变，相邻文件夹颜色错开） */
function tileGradientOf(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  const gradients = Object.values(CATEGORY_STYLE).map((style) => style.gradient);
  return gradients[hash % gradients.length] ?? gradients[0]!;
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

/* ==================== 图片预览（灯箱） ==================== */

/**
 * 是否为可在灯箱中预览的图片文件（pdf 等可内联类型仍走新标签打开）。
 *
 * @param file 文件
 * @returns 是否图片
 */
function isImageFile(file: FileItem): boolean {
  return categoryOf(file.ext) === 'image';
}

/** 当前预览的文件（null 表示灯箱关闭） */
const previewFile = ref<FileItem | null>(null);

/** 灯箱可切换的图片集合：当前筛选列表里的全部图片 */
const previewImages = computed(() => store.list.filter(isImageFile));

/** 当前图片在集合中的序号（-1 表示不在集合内，此时不显示页码） */
const previewIndex = computed(() =>
  previewImages.value.findIndex((item) => item.id === previewFile.value?.id),
);

/** 原图是否加载中（切换时先隐藏旧图，避免闪现上一张） */
const previewLoading = ref(false);

/**
 * 打开灯箱预览。
 *
 * @param file 要预览的图片文件
 */
function openPreview(file: FileItem): void {
  previewFile.value = file;
  previewLoading.value = true;
}

/** 关闭灯箱 */
function closePreview(): void {
  previewFile.value = null;
}

/**
 * 切换到上/下一张图片（在当前列表的图片集合内循环）。
 *
 * @param delta 方向：-1 上一张，1 下一张
 */
function stepPreview(delta: number): void {
  const count = previewImages.value.length;
  if (count === 0) return;

  const current = Math.max(previewIndex.value, 0);
  const next = previewImages.value[(current + delta + count) % count];
  if (!next) return;

  previewFile.value = next;
  previewLoading.value = true;
}

/**
 * 灯箱键盘操作：Esc 关闭，←/→ 切换。
 * 监听挂 window：灯箱内没有可聚焦元素，焦点仍留在外部文档上。
 *
 * @param event 键盘事件
 */
function onPreviewKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') closePreview();
  else if (event.key === 'ArrowLeft') stepPreview(-1);
  else if (event.key === 'ArrowRight') stepPreview(1);
}

// 灯箱开关时挂载/卸载键盘监听，并锁定 body 滚动（大图浏览时页面不应跟着滚）
watch(previewFile, (file) => {
  if (file) {
    window.addEventListener('keydown', onPreviewKeydown);
    document.body.style.overflow = 'hidden';
  } else {
    window.removeEventListener('keydown', onPreviewKeydown);
    document.body.style.overflow = '';
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onPreviewKeydown);
  document.body.style.overflow = '';
});
</script>

<template>
  <div
    class="files"
    :class="{ 'is-dragging': dragging }"
    @dragenter.prevent="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDrop"
  >
    <header class="page-head">
      <div>
        <h1 class="page-title">文件管理</h1>
        <p class="page-sub">本地文件与附件 · 支持预览、星标与快速检索</p>
      </div>
      <!-- 搜索与上传在页头右侧（对齐设计稿）：检索是高频动作，值得常驻 -->
      <div class="head-actions">
        <WbInput
          v-model="keywordInput"
          class="head-search"
          icon="search"
          size="sm"
          placeholder="搜索文件…"
          aria-label="搜索文件"
          clearable
        />
        <WbButton :loading="store.uploading" @click="picker?.click()">
          <template #icon><WbIcon name="upload" :size="15" /></template>
          上传文件
        </WbButton>
      </div>
      <input ref="picker" class="picker" type="file" multiple @change="onPicked" />
    </header>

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
            <!-- 回收站入口 + 列表/宫格切换：回收站常驻可见，
                 之前只藏在存储概览小字里（且有文件才显示），用户反馈找不到 -->
            <div class="head-tools">
              <button type="button" class="trash-entry" @click="trashOpen = true">
                <WbIcon name="trash" :size="14" />
                回收站
                <span v-if="store.overview && store.overview.trashedCount > 0" class="trash-count">
                  {{ store.overview.trashedCount }}
                </span>
              </button>

              <!-- 列表 / 宫格切换：只管这张卡的展示形态 -->
              <div class="view-toggle" role="group" aria-label="显示模式">
                <button
                  type="button"
                  :class="{ 'is-active': viewMode === 'list' }"
                  :aria-pressed="viewMode === 'list'"
                  aria-label="列表显示"
                  @click="setViewMode('list')"
                >
                  <WbIcon name="view-list" :size="15" />
                </button>
                <button
                  type="button"
                  :class="{ 'is-active': viewMode === 'grid' }"
                  :aria-pressed="viewMode === 'grid'"
                  aria-label="宫格显示"
                  @click="setViewMode('grid')"
                >
                  <WbIcon name="view-grid" :size="15" />
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- 分类筛选在列表卡内部（对齐设计稿）：筛选的是这张卡的内容 -->
        <div class="filter-pills">
          <button
            v-for="item in CATEGORIES"
            :key="item.key ?? 'all'"
            class="pill"
            :class="{ 'is-active': store.categoryFilter === item.key }"
            type="button"
            @click="store.setCategory(item.key)"
          >
            {{ item.label }}
          </button>
          <button
            class="pill"
            :class="{ 'is-active': store.starredOnly }"
            type="button"
            :aria-pressed="store.starredOnly"
            @click="store.toggleStarred()"
          >
            <WbIcon name="star" :size="13" />
            星标
          </button>
        </div>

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

        <!-- 宫格视图：缩略图在上、名称在下，悬停浮出操作 -->
        <div v-else-if="viewMode === 'grid'" class="file-grid">
          <div v-for="file in store.list" :key="file.id" class="file-tile">
            <div class="tile-thumb" :style="{ background: styleOf(file).gradient }">
              <img
                v-if="showThumb(file)"
                :src="store.rawUrl(file.id, true)"
                alt=""
                loading="lazy"
                draggable="false"
                @error="onThumbError(file.id)"
              />
              <b v-else>{{ styleOf(file).letter }}</b>

              <WbTooltip
                v-if="file.isStarred"
                content="已星标"
                style="position: absolute; top: 6px; right: 6px; z-index: 1; display: block"
              >
                <span class="tile-star" role="img" aria-label="已星标" style="position: static">
                  <WbIcon name="star" :size="11" />
                </span>
              </WbTooltip>

              <!-- 悬停/聚焦时浮出，动作与列表行一致（图片走灯箱） -->
              <div class="tile-acts">
                <button
                  v-if="isImageFile(file)"
                  type="button"
                  :aria-label="`预览 ${file.name}`"
                  @click="openPreview(file)"
                >
                  <WbIcon name="eye" :size="14" />
                </button>
                <a
                  v-else-if="file.previewable"
                  :href="store.rawUrl(file.id, true)"
                  target="_blank"
                  rel="noopener noreferrer"
                  :aria-label="`预览 ${file.name}`"
                >
                  <WbIcon name="eye" :size="14" />
                </a>
                <a
                  v-else
                  :href="store.rawUrl(file.id)"
                  :download="file.name"
                  :aria-label="`下载 ${file.name}`"
                >
                  <WbIcon name="download" :size="14" />
                </a>
                <button type="button" :aria-label="`重命名 ${file.name}`" @click="rename(file)">
                  <WbIcon name="edit" :size="14" />
                </button>
                <button
                  type="button"
                  :aria-label="file.isStarred ? '取消星标' : '加星标'"
                  :aria-pressed="file.isStarred"
                  @click="toggleStar(file)"
                >
                  <WbIcon name="star" :size="14" />
                </button>
                <button type="button" :aria-label="`删除 ${file.name}`" @click="remove(file)">
                  <WbIcon name="trash" :size="14" />
                </button>
              </div>
            </div>

            <WbTooltip
              :content="file.name"
              style="display: block; width: 100%; line-height: inherit"
            >
              <div class="tile-name">{{ file.name }}</div>
            </WbTooltip>
            <div class="tile-sub">{{ subOf(file) }} · {{ formatBytes(file.size) }}</div>
          </div>
        </div>

        <div v-else class="file-list">
          <div v-for="file in store.list" :key="file.id" class="file-row">
            <!-- 渐变 tile + 扩展名字母（对齐设计稿）；图片优先用缩略图 -->
            <span class="file-ico" :style="{ background: styleOf(file).gradient }">
              <img
                v-if="showThumb(file)"
                :src="store.rawUrl(file.id, true)"
                alt=""
                loading="lazy"
                draggable="false"
                @error="onThumbError(file.id)"
              />
              <b v-else>{{ styleOf(file).letter }}</b>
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
              <div class="file-sub">{{ subOf(file) }}</div>
            </div>

            <span class="file-size">{{ formatBytes(file.size) }}</span>
            <span class="file-date">{{ formatRelativeTime(file.createdAt) }}</span>

            <div class="file-acts">
              <!-- 图片走应用内灯箱；pdf 等可内联类型新标签打开；其余只能下载 -->
              <button
                v-if="isImageFile(file)"
                type="button"
                class="icon-act"
                :aria-label="`预览 ${file.name}`"
                @click="openPreview(file)"
              >
                <WbIcon name="eye" :size="15" />
              </button>
              <a
                v-else-if="file.previewable"
                class="icon-act"
                :href="store.rawUrl(file.id, true)"
                target="_blank"
                rel="noopener noreferrer"
                :aria-label="`预览 ${file.name}`"
              >
                <WbIcon name="eye" :size="15" />
              </a>
              <a
                v-else
                class="icon-act"
                :href="store.rawUrl(file.id)"
                :download="file.name"
                :aria-label="`下载 ${file.name}`"
              >
                <WbIcon name="download" :size="15" />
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
              <WbTooltip
                v-for="segment in storageSegments"
                :key="segment.category"
                :content="`${segment.label}：${formatBytes(segment.bytes)}`"
                :style="{ width: `${segment.percent}%`, height: '100%', display: 'flex' }"
              >
                <i :style="{ width: '100%', background: segment.gradient }" />
              </WbTooltip>
            </div>

            <ul class="storage-legend">
              <li v-for="item in store.overview.byCategory" :key="item.category">
                <span class="dot" :style="{ background: CATEGORY_STYLE[item.category].gradient }" />
                <span class="legend-label">{{ CATEGORY_STYLE[item.category].label }}</span>
                <span class="legend-value">{{ formatBytes(item.bytes) }}</span>
              </li>
            </ul>

            <div class="storage-foot">
              <span>数据库 {{ formatBytes(store.overview.databaseBytes) }}</span>
              <!-- 次要入口：始终可点，有软删文件时附上数量 -->
              <button type="button" class="storage-trash-link" @click="trashOpen = true">
                回收站<template v-if="store.overview.trashedCount > 0">
                  {{ store.overview.trashedCount }} 个
                </template>
              </button>
            </div>
          </template>

          <WbSkeleton v-else variant="text" :lines="4" />
        </WbCard>

        <WbCard>
          <template #header>
            <div class="card-head">
              <div class="card-title">快捷文件夹</div>
              <!-- 管理入口紧贴标题：它管的就是这一列 -->
              <button class="card-more" type="button" @click="managingFolders = true">
                管理 →
              </button>
            </div>
          </template>
          <div class="folder-list">
            <button
              class="folder-item"
              :class="{ 'is-active': store.folderFilter === null }"
              type="button"
              @click="store.setFolder(null)"
            >
              <span class="folder-tile tile-all">
                <WbIcon name="folder" :size="15" />
              </span>
              <span class="folder-main">
                <span class="folder-name">全部文件</span>
              </span>
            </button>
            <button
              v-for="folder in store.folders"
              :key="folder.id"
              class="folder-item"
              :class="{ 'is-active': store.folderFilter === folder.id }"
              type="button"
              @click="store.setFolder(folder.id)"
            >
              <span class="folder-tile" :style="{ background: tileGradientOf(folder.id) }">
                <WbIcon name="folder" :size="15" />
              </span>
              <span class="folder-main">
                <span class="folder-name">{{ folder.name }}</span>
                <span class="folder-meta">{{ folder.fileCount }} 个文件</span>
              </span>
              <span v-if="folder.isStarred" class="folder-tag">星标</span>
            </button>
            <p v-if="store.folders.length === 0" class="hint">
              还没有文件夹。上传时指定的「按月归档」文件夹会自动创建子目录。
            </p>
          </div>
        </WbCard>

        <!-- 星标快捷入口：取样展示，完整列表走「全部 →」的星标筛选 -->
        <WbCard>
          <template #header>
            <div class="card-head">
              <div class="card-title">星标文件</div>
              <button class="card-more" type="button" @click="showStarredAll">全部 →</button>
            </div>
          </template>

          <div v-if="starredPreview.length > 0" class="folder-list">
            <button
              v-for="file in starredPreview"
              :key="file.id"
              class="folder-item"
              type="button"
              @click="showStarredAll"
            >
              <span class="folder-tile tile-star">
                <WbIcon name="star" :size="14" />
              </span>
              <span class="folder-main">
                <span class="folder-name">{{ file.name }}</span>
                <span class="folder-meta">{{ formatBytes(file.size) }}</span>
              </span>
            </button>
          </div>
          <p v-else class="hint">还没有星标文件。点文件行上的星号即可收藏常用文件。</p>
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

    <!-- 图片灯箱：暗底大图 + 左右切换（Teleport 到 body，避免被卡片裁切） -->
    <Teleport to="body">
      <Transition name="lightbox">
        <div
          v-if="previewFile"
          class="lightbox"
          role="dialog"
          aria-modal="true"
          :aria-label="`预览 ${previewFile.name}`"
          @click.self="closePreview"
        >
          <header class="lightbox-head">
            <div class="lightbox-meta">
              <div class="lightbox-name">{{ previewFile.name }}</div>
              <div class="lightbox-sub">
                {{ subOf(previewFile) }} · {{ formatBytes(previewFile.size) }}
              </div>
            </div>
            <div class="lightbox-head-acts">
              <a
                class="lightbox-btn"
                :href="store.rawUrl(previewFile.id)"
                :download="previewFile.name"
                aria-label="下载原图"
              >
                <WbIcon name="download" :size="17" />
              </a>
              <button
                class="lightbox-btn"
                type="button"
                aria-label="关闭预览"
                @click="closePreview"
              >
                <WbIcon name="close" :size="17" />
              </button>
            </div>
          </header>

          <div class="lightbox-stage" @click.self="closePreview">
            <img
              :key="previewFile.id"
              class="lightbox-img"
              :class="{ 'is-loading': previewLoading }"
              :src="store.rawUrl(previewFile.id, true)"
              :alt="previewFile.name"
              draggable="false"
              @load="previewLoading = false"
              @error="previewLoading = false"
            />

            <template v-if="previewImages.length > 1">
              <button
                class="lightbox-nav lightbox-nav--prev"
                type="button"
                aria-label="上一张"
                @click="stepPreview(-1)"
              >
                <WbIcon name="chevron-left" :size="22" />
              </button>
              <button
                class="lightbox-nav lightbox-nav--next"
                type="button"
                aria-label="下一张"
                @click="stepPreview(1)"
              >
                <WbIcon name="chevron-right" :size="22" />
              </button>
            </template>
          </div>

          <footer v-if="previewImages.length > 1" class="lightbox-foot">
            {{ previewIndex + 1 }} / {{ previewImages.length }}
          </footer>
        </div>
      </Transition>
    </Teleport>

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

    <FilesTrashDialog v-model="trashOpen" />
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

/* 页头右侧动作区：搜索 + 上传（对齐设计稿） */
.head-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.head-search {
  width: 210px;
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

/* ---- 分类筛选（列表卡内部，对齐设计稿 .filter-pills） ---- */
.filter-pills {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  /* 顶部间距由 header 的 margin-bottom 提供，这里只补水平对齐 */
  padding: 0 14px 2px;
}

.pill {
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

.pill.is-active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

/* ---- 卡头右侧工具区：回收站入口 + 视图切换 ---- */
.head-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/* 回收站入口：与分类 pill 同语言的常驻按钮 */
.trash-entry {
  display: inline-flex;
  align-items: center;
  gap: 5px;

  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* 数量徽标：有软删文件时才渲染 */
.trash-count {
  min-width: 16px;
  padding: 0 4px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  line-height: 16px;
  text-align: center;
  font-variant-numeric: tabular-nums;
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

/* ---- 列表 / 宫格切换（卡头右侧的小分段钮） ---- */
.view-toggle {
  display: flex;
  gap: 2px;
  flex: none;

  padding: 2px;
  border-radius: @radius-pill;

  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);

  button {
    display: grid;
    place-items: center;

    width: 28px;
    height: 24px;
    border-radius: @radius-pill;

    color: var(--wb-color-text-3);

    .focus-ring();

    &:hover {
      color: var(--wb-color-text-1);
    }
  }

  button.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
  }
}

/* ---- 列表 ---- */
.grid {
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  gap: var(--wb-content-gap);
}

/* 列表卡是 flush 卡（行 hover 背景贴边），header 需自补内边距，与行内 14px 对齐 */
.span-8 {
  grid-column: span 8;

  :deep(.wb-card__header) {
    padding: 14px 14px 0;
  }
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
  /* WbCard header 是 flex 容器，子元素会被收缩成内容宽度；
     撑满后 space-between 才能把右侧动作（切换钮/管理→/全部→）推到卡头最右 */
  width: 100%;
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

/* 卡头右侧的文字链接（管理 → / 全部 →，对齐设计稿 .card-more） */
.card-more {
  font-size: 12px;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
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
  /* flush 卡没有底部 padding，列表自补一点收尾间距 */
  padding-bottom: 6px;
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

/* 渐变 tile：背景渐变由行内样式按大类给出，字母/图标白色 */
.file-ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 38px;
  height: 38px;
  border-radius: 11px;
  overflow: hidden;

  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);

  b {
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.5px;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;

    /* 兜底禁拖：拖缩略图不应发起原生图片拖拽，更不能误触上传 */
    -webkit-user-drag: none;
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

/* ---- 宫格视图 ---- */
.file-grid {
  display: grid;
  /* auto-fill + minmax：列数随卡宽自适应，窄屏自然收到 2 列 */
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: 10px;

  /* flush 卡自补内边距，与列表行的 14px 对齐 */
  padding: 2px 14px 8px;
}

.file-tile {
  display: flex;
  flex-direction: column;

  padding: 7px;
  border-radius: @radius-md;

  transition: background @dur-fast @ease-out;

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
  }
}

/* 缩略图区：渐变底（图片铺满），操作按钮悬停浮出 */
.tile-thumb {
  position: relative;
  display: grid;
  place-items: center;
  overflow: hidden;

  aspect-ratio: 4 / 3;
  border-radius: 10px;

  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);

  b {
    font-size: 24px;
    font-weight: 700;
    letter-spacing: 0.5px;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;

    /* 兜底禁拖：拖缩略图不应发起原生图片拖拽，更不能误触上传 */
    -webkit-user-drag: none;
  }
}

/* 星标角标：浅色底托住金色星，压在任意缩略图上都可读 */
.tile-star {
  position: absolute;
  top: 6px;
  right: 6px;
  z-index: 1;

  display: grid;
  place-items: center;

  width: 20px;
  height: 20px;
  border-radius: 50%;

  color: var(--wb-color-warning);
  background: color-mix(in srgb, var(--wb-color-surface-solid) 78%, transparent);
}

.tile-acts {
  position: absolute;
  inset: auto 0 0 0;
  z-index: 1;

  display: flex;
  justify-content: center;
  gap: 3px;

  padding: 14px 6px 6px;

  /* 底部渐暗托底：浅色图片上按钮也看得清 */
  background: linear-gradient(transparent, rgba(10, 10, 30, 0.45));

  opacity: 0;
  transition: opacity @dur-fast @ease-out;

  a,
  button {
    display: grid;
    place-items: center;

    width: 26px;
    height: 26px;
    border-radius: 8px;

    color: #fff;
    background: rgba(10, 10, 30, 0.35);

    .focus-ring();

    &:hover {
      background: rgba(10, 10, 30, 0.6);
    }
  }

  .file-tile:hover &,
  .file-tile:focus-within & {
    opacity: 1;
  }
}

.tile-name {
  margin-top: 7px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--wb-color-text-1);

  .truncate();
}

.tile-sub {
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);

  .truncate();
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

/* 回收站入口：沿用脚注的弱化文字，hover 提示可点（打开回收站弹层） */
.storage-trash-link {
  padding: 0;
  border: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
  background: none;
  transition: color 0.15s ease;

  &:hover {
    color: var(--wb-color-primary);
  }
}

/* ---- 快捷文件夹 / 星标文件（对齐设计稿 .row-list） ---- */
.folder-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.folder-item {
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 7px 8px;
  border-radius: @radius-md;

  text-align: left;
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

/* 文件夹 tile：渐变由行内样式按 id 散列给出 */
.folder-tile {
  display: grid;
  place-items: center;
  flex: none;

  width: 32px;
  height: 32px;
  border-radius: 10px;

  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

/* 「全部文件」用橙色实色渐变（比星标的金色更偏橙，两者可区分），
   与其他文件夹 tile 同为实色底；不参与 id 散列 */
.folder-tile.tile-all {
  background: linear-gradient(135deg, #fb923c, #ea580c);
}

.folder-tile.tile-star {
  background: linear-gradient(135deg, #fbbf24, #f59e0b);
}

.folder-main {
  flex: 1;
  min-width: 0;

  display: flex;
  flex-direction: column;
  gap: 1px;
}

.folder-name {
  font-size: 12.5px;
  font-weight: 500;

  .truncate();
}

.folder-meta {
  font-size: 11px;
  color: var(--wb-color-text-3);

  .truncate();
}

.folder-item.is-active .folder-meta {
  color: inherit;
  opacity: 0.75;
}

/* 右侧徽标（星标文件夹） */
.folder-tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  color: var(--wb-color-warning);
  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
  border: 1px solid color-mix(in srgb, var(--wb-color-warning) 30%, transparent);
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

/* ---- 图片灯箱 ---- */
.lightbox {
  position: fixed;
  inset: 0;
  z-index: @z-modal;

  display: flex;
  flex-direction: column;

  background: color-mix(in srgb, var(--wb-color-text-1) 62%, transparent);
  backdrop-filter: blur(10px);
}

.lightbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;

  padding: 14px 18px;
}

.lightbox-meta {
  min-width: 0;
}

.lightbox-name {
  font-size: 14px;
  font-weight: 600;
  color: #fff;

  .truncate();
}

.lightbox-sub {
  margin-top: 2px;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.65);
}

.lightbox-head-acts {
  display: flex;
  gap: 8px;
  flex: none;
}

.lightbox-btn {
  display: grid;
  place-items: center;

  width: 34px;
  height: 34px;
  border-radius: 10px;

  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.12);

  .focus-ring();

  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.2);
  }
}

.lightbox-stage {
  position: relative;
  flex: 1;
  min-height: 0;

  /* 用 flex 而非 grid：grid 的 auto 行高依赖内容，与 img 的百分比 max-height
     互相循环依赖会导致约束失效、大图撑破屏幕；flex 容器高度确定，约束可靠 */
  display: flex;
  align-items: center;
  justify-content: center;

  padding: 0 64px 12px;
}

.lightbox-img {
  display: block;
  max-width: 100%;
  max-height: 100%;

  border-radius: @radius-md;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.4);

  object-fit: contain;

  opacity: 1;
  transition: opacity @dur-base @ease-out;

  /* 切换图片时先隐藏：等新图 load 再淡入，避免闪现上一张 */
  &.is-loading {
    opacity: 0;
  }
}

.lightbox-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;

  display: grid;
  place-items: center;

  width: 40px;
  height: 40px;
  border-radius: 50%;

  color: rgba(255, 255, 255, 0.85);
  background: rgba(255, 255, 255, 0.12);

  .focus-ring();

  &:hover {
    color: #fff;
    background: rgba(255, 255, 255, 0.22);
  }
}

.lightbox-nav--prev {
  left: 14px;
}

.lightbox-nav--next {
  right: 14px;
}

.lightbox-foot {
  padding: 0 18px 14px;

  font-size: 12px;
  color: rgba(255, 255, 255, 0.65);
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 灯箱过渡：整体淡入淡出 */
.lightbox-enter-active,
.lightbox-leave-active {
  transition: opacity @dur-base @ease-out;
}

.lightbox-enter-from,
.lightbox-leave-to {
  opacity: 0;
}

/* 窄屏：收窄两侧留白与切换钮，给大图让空间 */
.only-bp(xs, {
  .lightbox-stage {
    padding: 0 12px 12px;
  }

  .lightbox-nav {
    width: 34px;
    height: 34px;
  }

  .lightbox-nav--prev {
    left: 8px;
  }

  .lightbox-nav--next {
    right: 8px;
  }
});

/* ---- 窄屏 ---- */
.only-bp(xs, {
  .span-8,
  .span-4 {
    grid-column: span 12;
  }

  .head-actions {
    width: 100%;
    flex-wrap: wrap;
  }

  .head-search {
    flex: 1;
    width: auto;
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
