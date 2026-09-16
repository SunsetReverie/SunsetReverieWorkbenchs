<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { formatRelativeTime } from '@workbench/core';
import {
  WbButton,
  WbEmpty,
  WbIcon,
  WbInput,
  WbModal,
  WbSkeleton,
  WbTag,
  confirmDialog,
  toast,
} from '@workbench/ui';
import type { Bookmark, BookmarkMeta } from '@workbench/shared';
import ContainerManager, { type ContainerItem } from '../components/ContainerManager.vue';
import { useBookmarksStore } from '../stores/bookmarks';

const store = useBookmarksStore();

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

/* ==================== 分类管理 ==================== */

/** 分类管理面板 */
const managingCategories = ref(false);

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

onMounted(() => void store.refresh());

onBeforeUnmount(() => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

// 搜索防抖
watch(keywordInput, (value) => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
  keywordTimer = window.setTimeout(() => void store.setKeyword(value.trim()), 300);
});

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
      <WbButton @click="openCreate">
        <template #icon><WbIcon name="plus" :size="15" /></template>
        新建收藏
      </WbButton>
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
      </div>

      <div class="tools__right">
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

        <div class="tools__search">
          <WbInput
            v-model="keywordInput"
            icon="search"
            size="sm"
            placeholder="搜索标题、描述与网址"
            aria-label="搜索收藏"
            clearable
          />
        </div>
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
            <WbTag v-for="tagId in bookmark.tagIds" :key="tagId" size="sm">{{ tagId }}</WbTag>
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
          <WbButton size="sm" variant="glass" :loading="fetching" @click="grabMeta">
            {{ fetching ? '抓取中…' : '抓取信息' }}
          </WbButton>
        </div>

        <p v-if="grabbed" class="form__hint">已从站点读取：{{ grabbed.title || '（无标题）' }}</p>
        <p v-else class="form__hint">
          可以直接保存，站点信息会由服务端自动抓取；抓不到也不影响收藏。
        </p>

        <WbInput v-model="draftTitle" placeholder="标题（可留空自动抓取）" aria-label="标题" />

        <!--
          这里用原生 textarea：`WbTextarea` 组件还没做（在待补清单里）。
          与其为它临时造一个「只在两处用」的组件，不如先显式用原生元素并标注，
          等真正需要自适应高度、字数统计时再抽。
        -->
        <textarea
          v-model="draftDescription"
          class="form__textarea"
          rows="3"
          placeholder="描述（可留空）"
          aria-label="描述"
        />

        <label class="form__field">
          <span class="form__label">分类</span>
          <select v-model="draftCategoryId" class="form__select" aria-label="分类">
            <option value="">未分类</option>
            <option v-for="item in store.categories" :key="item.id" :value="item.id">
              {{ item.name }}
            </option>
          </select>
        </label>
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
  gap: 5px;
  flex-wrap: wrap;
}

.tools__right {
  display: flex;
  align-items: center;
  gap: @space-2;
}

/*
 * 「管理」用虚线边框，与旁边的筛选 chip 明确区分。
 *
 * 它和 chip 长得一样的话，用户会以为点了会**筛选**出什么东西，
 * 而它其实打开一个面板 —— 同一个位置上的相同外观承担两种行为，
 * 点错一次就够让人不再信任这排按钮了。
 */
.chip--manage {
  border-style: dashed;
  color: var(--wb-color-text-3);

  &:hover {
    color: var(--wb-color-text-1);
    border-color: var(--wb-color-primary);
  }
}

.tools__search {
  width: 230px;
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
}

.form__hint {
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.form__textarea {
  width: 100%;
  padding: 10px 13px;
  border-radius: 13px;
  resize: vertical;

  font-family: var(--wb-font-family);
  font-size: 13px;
  line-height: 1.6;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  &::placeholder {
    color: var(--wb-color-text-3);
  }
}

.form__field {
  display: flex;
  align-items: center;
  gap: @space-3;
}

.form__label {
  flex: none;
  width: 40px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.form__select {
  flex: 1;
  height: 38px;
  padding: 0 12px;
  border-radius: 13px;

  font-size: 13px;
  color: var(--wb-color-text-1);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);
}

/* ---- 窄屏 ---- */
.only-bp(xs, {
  .tools__search {
    width: 100%;
  }

  .tools__right {
    width: 100%;
  }
});
</style>
