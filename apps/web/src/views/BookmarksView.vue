<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { formatRelativeTime, resolveTagColor } from '@workbench/core';
import {
  WbButton,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbSelect,
  WbSkeleton,
  WbTag,
  WbTextarea,
  confirmDialog,
  toast,
  type Tone,
} from '@workbench/ui';
import type { Bookmark, BookmarkMeta } from '@workbench/shared';
import BookmarksImportDialog from '../components/BookmarksImportDialog.vue';
import ContainerManager, { type ContainerItem } from '../components/ContainerManager.vue';
import TagPicker from '../components/TagPicker.vue';
import { useBookmarksStore } from '../stores/bookmarks';
import { useTagsStore } from '../stores/tags';

const store = useBookmarksStore();
const tagsStore = useTagsStore();
const route = useRoute();

/* ==================== 本地交互状态 ==================== */

/** 搜索词（防抖后交给 store） */
const keywordInput = ref('');
let keywordTimer: number | null = null;

/** 新建弹窗 */
const creating = ref(false);
const draftUrl = ref('');
const draftTitle = ref('');
const draftDescription = ref('');
const draftCategoryId = ref('');
/** 新建时挂的标签（提交时随表单一并写入） */
const draftTagIds = ref<string[]>([]);
/** 是否正在抓取元数据 */
const fetching = ref(false);
/** 是否正在保存 */
const saving = ref(false);
/** 抓取结果（用于展示「已自动填充」这类反馈） */
const grabbed = ref<BookmarkMeta | null>(null);

/**
 * 图标加载失败的收藏 id。
 *
 * 放在视图里而不是每个卡片自己一个组件状态：卡片是 `<a>`，
 * 拆成组件只为了存一个布尔值，代价大于收益。
 */
const failedFavicons = ref<Set<string>>(new Set());

/** 卡片图标底色：按域名哈希取色，同一个站点始终同色 */
const TINTS = [
  'linear-gradient(135deg, #a78bfa, #7c5cff)',
  'linear-gradient(135deg, #7cc4ff, #3b82f6)',
  'linear-gradient(135deg, #6ee7d7, #2dd4bf)',
  'linear-gradient(135deg, #ffc46b, #f59e0b)',
  'linear-gradient(135deg, #ff9ecb, #ec4899)',
  'linear-gradient(135deg, #86efac, #22c55e)',
  'linear-gradient(135deg, #ff7a6b, #f4567a)',
];

/* ==================== 派生数据 ==================== */

/** 筛选胶囊数据（全部 / 各分类 / 未分类） */
const filterOptions = computed(() => [
  { key: null as string | null, name: '全部', count: store.total },
  ...store.categories.map((item) => ({
    key: item.id as string | null,
    name: item.name,
    count: item.bookmarkCount,
  })),
  { key: 'uncategorized' as string | null, name: '未分类', count: store.uncategorizedCount },
]);

/* ==================== 卡片标签展示 ==================== */

/*
 * 卡片上的标签 chip 需要字典把 id 翻译成名字与颜色。
 * 字典没就绪前不渲染 chip —— 否则每个 id 都查不到，
 * 会先闪一片「已删除的标签」（与 TagPicker 同一套防护，见其 nameOf 注释）。
 */
const bookmarkTagsById = computed(
  () => new Map(tagsStore.listFor('bookmark').map((tag) => [tag.id, tag])),
);

/**
 * 取标签的展示名（字典就绪后调用）。
 *
 * @param id 标签 id
 * @returns 标签名；标签被删时给可读占位
 */
function tagNameOf(id: string): string {
  return bookmarkTagsById.value.get(id)?.name ?? '已删除的标签';
}

/**
 * 取标签色（显式色优先，无色按名称哈希兜底，与待办 / 笔记同规则）。
 *
 * @param id 标签 id
 * @returns 语义色
 */
function tagToneOf(id: string): Tone {
  const tag = bookmarkTagsById.value.get(id);
  return tag ? resolveTagColor(tag) : 'default';
}

/* ==================== 分类管理 ==================== */

/** 分类管理面板 */
const managingCategories = ref(false);

/** 批量导入弹层 */
const importOpen = ref(false);

/** 是否正在导出 */
const exporting = ref(false);

/**
 * 导出全部收藏为 Netscape 书签 HTML 并触发下载。
 *
 * 后端生成 HTML（数据权威、全量），这里只负责把字符串落成文件；
 * 走 API 封装而不是 `<a href>` 直链，鉴权与错误处理保持一致。
 */
async function exportAll(): Promise<void> {
  if (exporting.value) return;
  exporting.value = true;
  try {
    const result = await store.exportBookmarks();
    const blob = new Blob([result.content], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `bookmarks-${new Date().toISOString().slice(0, 10)}.html`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success(`已导出 ${result.count} 条收藏`);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导出失败');
  } finally {
    exporting.value = false;
  }
}

/**
 * 交给管理面板的容器列表。
 *
 * 面板只认 `{ id, name, count }`，因此把 `bookmarkCount` 映射成 `count` ——
 * 面板不需要知道是哪个模块的字段（换成文件夹时同理）。
 */
const categoryItems = computed<ContainerItem[]>(() =>
  store.categories.map((item) => ({
    id: item.id,
    name: item.name,
    count: item.bookmarkCount,
  })),
);

/** 新建表单的分类下拉选项：空值 = 未分类（draftCategoryId 的零值就是 ''） */
const categoryOptions = computed(() => [
  { value: '', label: '未分类' },
  ...store.categories.map((item) => ({ value: item.id, label: item.name })),
]);

/**
 * 新建分类。
 *
 * 三个回调都**先提示再抛出**：面板靠「有没有抛错」决定要不要保留输入，
 * 因此这里不能把错误咽掉 —— 同名冲突时用户想改的正是刚输入的那几个字。
 *
 * @param name 分类名
 */
async function onCreateCategory(name: string): Promise<void> {
  try {
    await store.createCategory(name);
    toast.success('已新建分类');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '新建分类失败');
    throw error;
  }
}

/**
 * 重命名分类。
 *
 * @param id 分类 id
 * @param name 新名字
 */
async function onRenameCategory(id: string, name: string): Promise<void> {
  try {
    await store.renameCategory(id, name);
    toast.success('已重命名');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '重命名失败');
    throw error;
  }
}

/**
 * 删除分类。
 *
 * @param id 分类 id
 */
async function onRemoveCategory(id: string): Promise<void> {
  try {
    await store.removeCategory(id);
    toast.success('已删除分类');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除分类失败');
    throw error;
  }
}

/* ==================== 生命周期 ==================== */

onMounted(() => {
  // 命令面板点开收藏结果时会带 ?q=，这里接住它做真实预筛
  const q = typeof route.query.q === 'string' ? route.query.q.trim() : '';
  if (q) keywordInput.value = q;
  void store.refresh();
  // 卡片 chip 与新建表单都要用 bookmark 字典；store 内部只拉一次
  void tagsStore.load('bookmark');
});

onBeforeUnmount(() => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

// 搜索防抖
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

/* ==================== 展示辅助 ==================== */

/**
 * 取图标底色。
 *
 * @param domain 域名
 * @returns CSS 渐变
 */
function tintOf(domain: string): string {
  let hash = 0;
  for (const char of domain) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return TINTS[hash % TINTS.length] ?? TINTS[0]!;
}

/**
 * 取站点首字母（无图标时的降级展示）。
 *
 * @param domain 域名
 * @returns 单个字符
 */
function initialOf(domain: string): string {
  return (
    domain
      .replace(/^[^a-z0-9\u4e00-\u9fff]+/i, '')
      .charAt(0)
      .toUpperCase() || '?'
  );
}

/**
 * 是否显示图标。
 *
 * @param bookmark 收藏
 * @returns 是否用图片
 */
function showFavicon(bookmark: Bookmark): boolean {
  return Boolean(bookmark.faviconUrl) && !failedFavicons.value.has(bookmark.id);
}

/**
 * 标记图标加载失败，降级为首字母色块。
 *
 * @param id 收藏 id
 */
function onFaviconError(id: string): void {
  const next = new Set(failedFavicons.value);
  next.add(id);
  failedFavicons.value = next;
}

/* ==================== 交互 ==================== */

/** 打开新建弹窗并重置表单 */
function openCreate(): void {
  creating.value = true;
  draftUrl.value = '';
  draftTitle.value = '';
  draftDescription.value = '';
  draftCategoryId.value = '';
  draftTagIds.value = [];
  grabbed.value = null;
}

/** 抓取当前草稿地址的元数据 */
async function grabMeta(): Promise<void> {
  const url = draftUrl.value.trim();
  if (!url) {
    toast.warning('请先填写网址');
    return;
  }

  fetching.value = true;
  try {
    const meta = await store.previewMeta(url);
    grabbed.value = meta;
    // 只填空字段：用户已经手填的内容不应该被覆盖
    if (!draftTitle.value.trim()) draftTitle.value = meta.title;
    if (!draftDescription.value.trim()) draftDescription.value = meta.description;
    toast.success('已抓取站点信息');
  } catch (error) {
    grabbed.value = null;
    toast.error(error instanceof Error ? error.message : '抓取失败，请手动填写');
  } finally {
    fetching.value = false;
  }
}

/** 提交新建 */
async function submitCreate(): Promise<void> {
  const url = draftUrl.value.trim();
  if (!url) {
    toast.warning('请填写网址');
    return;
  }

  saving.value = true;
  try {
    await store.create({
      url,
      title: draftTitle.value.trim() || undefined,
      description: draftDescription.value.trim() || undefined,
      categoryId: draftCategoryId.value || null,
      tagIds: draftTagIds.value,
      // 用户没手动抓过就由服务端抓：新建收藏时自动补全是最省事的行为
      fetchMeta: grabbed.value === null,
    });
    creating.value = false;
    toast.success('已添加到收藏夹');
  } catch (error) {
    // 重复收藏是常见情况，用后端给的文案（它区分了「已存在」与「曾删除」）
    toast.error(error instanceof Error ? error.message : '添加失败');
  } finally {
    saving.value = false;
  }
}

/**
 * 切换星标。
 *
 * @param bookmark 收藏
 */
async function toggleStar(bookmark: Bookmark): Promise<void> {
  try {
    await store.toggleStar(bookmark.id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '操作失败');
  }
}

/**
 * 删除收藏。
 *
 * @param bookmark 收藏
 */
async function remove(bookmark: Bookmark): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这条收藏？',
    description: `「${bookmark.title || bookmark.domain}」将从收藏夹移除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(bookmark.id);
    toast.success('已删除');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/**
 * 刷新某条收藏的元数据。
 *
 * @param bookmark 收藏
 */
async function refreshMeta(bookmark: Bookmark): Promise<void> {
  try {
    await store.refreshMeta(bookmark.id);
    toast.success('已更新站点信息');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '刷新失败');
  }
}
</script>

<template>
  <div class="favs">
    <header class="page-head">
      <div>
        <h1 class="page-title">收藏夹</h1>
        <p class="page-sub">网页 · 文章 · 资源一站式收藏 · 全文检索</p>
      </div>
      <div class="page-head__actions">
        <div class="head-search">
          <WbInput
            v-model="keywordInput"
            icon="search"
            size="sm"
            placeholder="搜索标题、描述与网址"
            aria-label="搜索收藏"
            clearable
          />
        </div>
        <WbButton variant="ghost" size="sm" @click="importOpen = true">
          <template #icon><WbIcon name="upload" :size="14" /></template>
          导入
        </WbButton>
        <WbButton variant="ghost" size="sm" :loading="exporting" @click="exportAll">
          <template #icon><WbIcon name="download" :size="14" /></template>
          导出
        </WbButton>
        <WbButton @click="openCreate">
          <template #icon><WbIcon name="plus" :size="15" /></template>
          新建收藏
        </WbButton>
      </div>
    </header>

    <!-- 工具栏 -->
    <div class="tools">
      <div class="tools__pills">
        <button
          v-for="option in filterOptions"
          :key="option.key ?? 'all'"
          class="chip"
          :class="{ 'is-active': store.categoryFilter === option.key }"
          type="button"
          @click="store.setCategoryFilter(option.key)"
        >
          {{ option.name }}
          <span class="chip__count">{{ option.count }}</span>
        </button>

        <!--
          管理入口放在分类 chip 的**末尾**：它属于「分类」这一组，
          放到工具栏右侧会让人以为它管的是别的。
        -->
        <button class="chip chip--manage" type="button" @click="managingCategories = true">
          <WbIcon name="settings" :size="13" />
          管理
        </button>

        <button
          class="chip chip--star"
          :class="{ 'is-active': store.starredOnly }"
          type="button"
          :aria-pressed="store.starredOnly"
          @click="store.toggleStarredFilter()"
        >
          <WbIcon name="star" :size="13" />
          只看星标
        </button>
      </div>
    </div>

    <!-- 加载中 -->
    <div v-if="store.loading && store.list.length === 0" class="fav-grid">
      <WbSkeleton v-for="index in 8" :key="index" variant="rect" width="100%" :height="132" />
    </div>

    <!-- 空态 -->
    <WbEmpty
      v-else-if="store.list.length === 0"
      icon="star"
      :title="store.hasFilter ? '没有符合条件的收藏' : '收藏夹还是空的'"
      :description="
        store.hasFilter
          ? '换一个分类或清空搜索词再看看。'
          : '把常看的文档、文章丢进来，之后可以用 ⌘K 直接搜到。'
      "
    >
      <WbButton size="sm" @click="openCreate">添加第一条收藏</WbButton>
    </WbEmpty>

    <!-- 卡片栅格 -->
    <div v-else class="fav-grid">
      <div v-for="bookmark in store.list" :key="bookmark.id" class="fav-card wb-glass">
        <a
          class="fav-card__link"
          :href="bookmark.url"
          target="_blank"
          rel="noopener noreferrer"
          :aria-label="`打开 ${bookmark.title || bookmark.domain}`"
        >
          <div class="fav-head">
            <span class="fav-ico" :style="{ background: tintOf(bookmark.domain) }">
              <img
                v-if="showFavicon(bookmark)"
                :src="bookmark.faviconUrl ?? ''"
                alt=""
                loading="lazy"
                @error="onFaviconError(bookmark.id)"
              />
              <template v-else>{{ initialOf(bookmark.domain) }}</template>
            </span>

            <span class="fav-text">
              <span class="fav-title">{{ bookmark.title || bookmark.domain }}</span>
              <span class="fav-domain">{{ bookmark.domain }}</span>
            </span>
          </div>

          <p v-if="bookmark.description" class="fav-snippet">{{ bookmark.description }}</p>

          <div class="fav-foot">
            <!-- 字典就绪后才渲染：否则 id 查不到名字，会闪一片「已删除的标签」 -->
            <template v-if="tagsStore.isLoaded('bookmark')">
              <WbTag
                v-for="tagId in bookmark.tagIds"
                :key="tagId"
                size="sm"
                :tone="tagToneOf(tagId)"
              >
                {{ tagNameOf(tagId) }}
              </WbTag>
            </template>
            <span class="fav-time">{{ formatRelativeTime(bookmark.updatedAt) }}</span>
          </div>
        </a>

        <!--
          星标按钮是链接的**兄弟节点**而不是子节点：
          交互元素不能嵌套在 `<a>` 里（HTML 规范不允许，读屏也会混乱），
          因此用绝对定位叠在右上角。
        -->
        <button
          class="fav-star"
          :class="{ 'is-on': bookmark.isStarred }"
          type="button"
          :aria-label="bookmark.isStarred ? '取消星标' : '加星标'"
          :aria-pressed="bookmark.isStarred"
          @click="toggleStar(bookmark)"
        >
          <WbIcon name="star" :size="15" />
        </button>

        <!-- 悬停时才出现的次要操作，避免卡片常态下堆满按钮 -->
        <div class="fav-actions">
          <button type="button" aria-label="刷新站点信息" @click="refreshMeta(bookmark)">
            <WbIcon name="refresh" :size="14" />
          </button>
          <button type="button" aria-label="删除收藏" @click="remove(bookmark)">
            <WbIcon name="trash" :size="14" />
          </button>
        </div>
      </div>
    </div>

    <!-- ==================== 新建收藏 ==================== -->
    <WbModal
      :model-value="creating"
      title="新建收藏"
      size="md"
      @update:model-value="(visible: boolean) => !visible && (creating = false)"
    >
      <div class="form">
        <div class="form__row">
          <WbInput v-model="draftUrl" placeholder="https://example.com/article" aria-label="网址" />
          <WbButton size="md" variant="glass" :loading="fetching" @click="grabMeta">
            {{ fetching ? '抓取中…' : '抓取信息' }}
          </WbButton>
        </div>

        <p v-if="grabbed" class="form__hint">已从站点读取：{{ grabbed.title || '（无标题）' }}</p>
        <p v-else class="form__hint">
          可以直接保存，站点信息会由服务端自动抓取；抓不到也不影响收藏。
        </p>

        <WbInput v-model="draftTitle" placeholder="标题（可留空自动抓取）" aria-label="标题" />

        <!-- 组件已在待办模块落地（见 PLAN.md 待补清单），这里换成统一的多行输入 -->
        <WbTextarea
          v-model="draftDescription"
          :rows="3"
          placeholder="描述（可留空）"
          aria-label="描述"
        />

        <!-- 分类 / 标签不带文字标签：控件占满整行，语义靠 aria-label 与 placeholder -->
        <WbSelect
          v-model="draftCategoryId"
          :options="categoryOptions"
          aria-label="分类"
          style="width: 100%"
        />

        <!--
          标签与待办 / 笔记共用同一个 TagPicker（scope 隔离字典）：
          先选后存 —— 提交时随表单一并写入，不在编辑态逐个打请求。
        -->
        <TagPicker v-model:tag-ids="draftTagIds" scope="bookmark" aria-label="标签" />
      </div>

      <template #footer="{ close }">
        <WbButton variant="ghost" size="sm" @click="close">取消</WbButton>
        <WbButton size="sm" :loading="saving" @click="submitCreate">添加</WbButton>
      </template>
    </WbModal>

    <ContainerManager
      v-model="managingCategories"
      title="管理分类"
      container="分类"
      noun="收藏"
      orphan-label="未分类"
      placeholder="新分类名称"
      :items="categoryItems"
      :on-create="onCreateCategory"
      :on-rename="onRenameCategory"
      :on-remove="onRemoveCategory"
    />

    <BookmarksImportDialog v-model="importOpen" />
  </div>
</template>

<style scoped lang="less">
.favs {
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

/* 页头右侧动作区：搜索框 + 新建按钮同一行（对齐设计稿） */
.page-head__actions {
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

/* ---- 工具栏 ---- */
.tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  flex-wrap: wrap;
}

.tools__pills {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;

  height: 34px;
  padding: 0 16px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 13px;
  font-weight: 500;
  color: var(--wb-color-text-2);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));

  transition:
    transform @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out,
    color @dur-fast @ease-out,
    border-color @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    transform: translateY(-1px);
  }
}

.chip.is-active {
  color: var(--wb-color-on-primary);
  font-weight: 600;
  background: var(--wb-gradient);
  border-color: transparent;
  box-shadow: 0 5px 14px var(--wb-glow);
}

/*
 * 「管理」用虚线边框，与旁边的筛选 chip 明确区分。
 *
 * 它和 chip 长得一样的话，用户会以为点了会**筛选**出什么东西，
 * 而它其实打开一个面板 —— 同一个位置上的相同外观承担两种行为，
 * 点错一次就够让人不再信任这排按钮了。
 *
 * 必须写在 .chip 基类之后：border-style 要覆盖基类的 border 简写。
 */
.chip--manage {
  border-style: dashed;
  color: var(--wb-color-text-3);

  &:hover {
    color: var(--wb-color-text-1);
    border-color: var(--wb-color-primary);
  }
}

.chip__count {
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

/* ---- 卡片栅格（设计稿为 4 列） ---- */
.fav-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--wb-content-gap);
}

.fav-card {
  position: relative;
  overflow: hidden;

  transition:
    transform @dur-fast @ease-out,
    box-shadow @dur-fast @ease-out;

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 12px 28px rgb(0 0 0 / 10%);
  }
}

/* 链接铺满整张卡：点哪儿都能打开，同时保留中键/Cmd 开新标签页 */
.fav-card__link {
  display: block;
  padding: 15px 16px;
  color: inherit;
  text-decoration: none;

  .focus-ring();
}

.fav-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.fav-ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 36px;
  height: 36px;
  border-radius: 12px;
  overflow: hidden;

  font-size: 15px;
  font-weight: 700;
  color: #fff;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    // 有些站点的 favicon 是浅色图，垫一层白底保证可见
    background: #fff;
  }
}

.fav-text {
  flex: 1;
  min-width: 0;
  /* 给右上角的星标让位，否则长标题会钻到星星下面 */
  padding-right: 22px;
}

.fav-title {
  display: block;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);

  .truncate();
}

.fav-domain {
  display: block;
  margin-top: 1px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);

  .truncate();
}

.fav-snippet {
  margin-top: 9px;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--wb-color-text-2);

  .clamp-lines(2);
}

.fav-foot {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 10px;
}

.fav-time {
  margin-left: auto;
  font-size: 11px;
  color: var(--wb-color-text-3);

  /* 悬停退场：操作按钮绝对定位在同一角落，时间不消失就会被叠住 */
  transition: opacity @dur-fast @ease-out;
}

.fav-star {
  position: absolute;
  top: 13px;
  right: 13px;
  z-index: 1;

  display: grid;
  place-items: center;

  width: 24px;
  height: 24px;
  border-radius: 50%;

  color: color-mix(in srgb, var(--wb-color-text-3) 70%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-warning);
    background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
  }
}

.fav-star.is-on {
  color: var(--wb-color-warning);
}

.fav-actions {
  position: absolute;
  right: 10px;
  bottom: 10px;
  z-index: 1;

  display: flex;
  gap: 2px;

  /* 常态隐藏，悬停或键盘聚焦时出现 —— 避免卡片上堆满按钮 */
  opacity: 0;
  transition: opacity @dur-fast @ease-out;

  button {
    display: grid;
    place-items: center;

    width: 24px;
    height: 24px;
    border-radius: 8px;

    color: var(--wb-color-text-3);
    background: color-mix(in srgb, var(--wb-color-surface-solid) 70%, transparent);

    .focus-ring();

    &:hover {
      color: var(--wb-color-text-1);
    }
  }
}

.fav-card:hover .fav-actions,
.fav-card:focus-within .fav-actions {
  opacity: 1;
}

/* 同一触发条件下时间让位：右下角「时间 ⇄ 操作」交叉切换，而不是叠在一起 */
.fav-card:hover .fav-time,
.fav-card:focus-within .fav-time {
  opacity: 0;
}

/* ---- 表单 ---- */
.form {
  display: flex;
  flex-direction: column;
  gap: @space-3;
}

.form__row {
  display: flex;
  align-items: center;
  gap: @space-2;

  > :first-child {
    flex: 1;
    min-width: 0;
  }

  /* 抓取按钮与输入框同高：WbButton md 是 40px，WbInput md 是 42px */
  :deep(.wb-button) {
    height: 42px;
  }
}

.form__hint {
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

/* ---- 窄屏 ---- */
.only-bp(xs, {
  .page-head {
    flex-wrap: wrap;
  }

  .page-head__actions {
    width: 100%;
  }

  .head-search {
    flex: 1;
  }
});
</style>
