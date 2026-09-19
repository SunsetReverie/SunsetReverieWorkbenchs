<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { WbIcon, WbInput, WbKbd, useFocusTrap, useScrollLock, type IconName } from '@workbench/ui';
import type { SearchEntityType, SearchHit, SearchResult } from '@workbench/shared';
import { api } from '../api/client';

defineOptions({ name: 'CommandPalette' });

/**
 * 命令面板（⌘K 全局搜索）。
 *
 * 与顶栏那个「搜索框外观的按钮」是同一件事的两个入口：
 * 按钮负责「让人知道有这个功能」，⌘K 负责「熟手一步到位」。
 */

const emit = defineEmits<{
  /** 请求关闭 */
  close: [];
}>();

const router = useRouter();

const panelRef = ref<HTMLElement | null>(null);
const inputRef = ref<InstanceType<typeof WbInput> | null>(null);

const keyword = ref('');
const hits = ref<SearchHit[]>([]);
const tookMs = ref(0);
const searching = ref(false);
const error = ref<string | null>(null);

/** 当前高亮项下标（键盘导航用） */
const activeIndex = ref(0);

/** 搜索防抖计时器 */
let searchTimer: number | null = null;

/** 搜索请求序号：只接受最后一次请求的结果，避免慢响应覆盖新结果 */
let requestSeq = 0;

const active = ref(true);
useScrollLock(active);
useFocusTrap(panelRef, active);

/** 类型 → 图标 */
const TYPE_ICON: Record<SearchEntityType, IconName> = {
  note: 'note',
  todo: 'todo',
  bookmark: 'star',
  file: 'folder',
};

/** 类型 → 中文名 */
const TYPE_LABEL: Record<SearchEntityType, string> = {
  note: '笔记',
  todo: '待办',
  bookmark: '收藏',
  file: '文件',
};

/** 是否有结果可导航 */
const hasHits = computed(() => hits.value.length > 0);

/**
 * 执行搜索。
 *
 * @param text 关键词
 */
async function runSearch(text: string): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) {
    hits.value = [];
    error.value = null;
    return;
  }

  const seq = ++requestSeq;
  searching.value = true;
  error.value = null;

  try {
    const result = await api.get<SearchResult>('/search', { q: trimmed, limit: 20 });
    // 慢响应可能后到：只认最后一次请求，否则会出现「输入已清空但结果又冒出来」
    if (seq !== requestSeq) return;
    hits.value = result.hits;
    tookMs.value = result.tookMs;
    activeIndex.value = 0;
  } catch (err) {
    if (seq !== requestSeq) return;
    error.value = err instanceof Error ? err.message : '搜索失败';
    hits.value = [];
  } finally {
    if (seq === requestSeq) searching.value = false;
  }
}

/**
 * 打开某条结果。
 *
 * @param hit 搜索结果
 */
function openHit(hit: SearchHit): void {
  if (hit.type === 'note') {
    void router.push({ name: 'notes', query: { id: hit.id } });
  } else if (hit.type === 'todo') {
    void router.push({ name: 'todos' });
  } else if (hit.type === 'bookmark') {
    // 收藏列表是卡片栅格，没有「打开某一条」的路由参数；
    // 用关键词预筛到该条所在的位置，比让用户自己再找一遍更快
    void router.push({ name: 'bookmarks', query: { q: hit.title } });
  } else if (hit.type === 'file') {
    // 文件列表同样没有「打开某一条」的参数，用关键词预筛
    void router.push({ name: 'files', query: { q: hit.title } });
  } else {
    return;
  }
  emit('close');
}

/**
 * 键盘导航。
 *
 * @param event 键盘事件
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }

  if (!hasHits.value) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % hits.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + hits.value.length) % hits.value.length;
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const hit = hits.value[activeIndex.value];
    if (hit) openHit(hit);
  }
}

/** 悬停时同步高亮，保证鼠标与键盘不打架 */
watch(activeIndex, () => {
  const el = panelRef.value?.querySelector<HTMLElement>('.palette-item.is-active');
  el?.scrollIntoView({ block: 'nearest' });
});

// 输入防抖：200ms。本地 FTS5 检索在毫秒级，没必要等太久
watch(keyword, (value) => {
  if (searchTimer !== null) window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void runSearch(value), 200);
});

onMounted(async () => {
  await nextTick();
  inputRef.value?.focus();
});

onBeforeUnmount(() => {
  if (searchTimer !== null) window.clearTimeout(searchTimer);
});
</script>

<template>
  <Teleport to="body">
    <div class="palette" role="dialog" aria-modal="true" aria-label="全局搜索">
      <div class="palette__mask" @click="emit('close')" />

      <div ref="panelRef" class="palette__panel wb-glass" @keydown="onKeydown">
        <div class="palette__head">
          <WbInput
            ref="inputRef"
            v-model="keyword"
            icon="search"
            placeholder="搜索笔记、待办…"
            aria-label="搜索关键词"
            clearable
          >
            <!--
              Esc 提示融进输入框内部（对齐设计稿搜索框 .kbd 的位置），
              外挂成独立胶囊会像多出来的一块。有关键词时让位给清空按钮：
              那时用户的心思在结果上，Esc 的提示价值最低。
            -->
            <template v-if="!keyword.trim()" #suffix>
              <WbKbd :keys="['Esc']" />
            </template>
          </WbInput>
        </div>

        <div class="palette__body">
          <p v-if="error" class="palette__hint is-error">{{ error }}</p>

          <p v-else-if="!keyword.trim()" class="palette__hint">
            输入关键词开始搜索。支持中文子串匹配（如「玻璃」「布局」）， 范围覆盖笔记与待办。
          </p>

          <p v-else-if="searching && !hasHits" class="palette__hint">搜索中…</p>

          <p v-else-if="!hasHits" class="palette__hint">
            没有匹配结果。换个关键词，或确认内容确实已保存。
          </p>

          <template v-else>
            <button
              v-for="(hit, index) in hits"
              :key="`${hit.type}-${hit.id}`"
              class="palette-item"
              :class="{ 'is-active': index === activeIndex }"
              type="button"
              @click="openHit(hit)"
              @mouseenter="activeIndex = index"
            >
              <span class="palette-item__ico">
                <WbIcon :name="TYPE_ICON[hit.type]" :size="15" />
              </span>

              <span class="palette-item__body">
                <span class="palette-item__title">{{ hit.title }}</span>
                <span v-if="hit.excerpt" class="palette-item__excerpt">{{ hit.excerpt }}</span>
              </span>

              <span class="palette-item__type">{{ TYPE_LABEL[hit.type] }}</span>
            </button>

            <p class="palette__foot">
              ↑↓ 选择 · Enter 打开 · Esc 关闭 · 本地检索耗时 {{ tookMs }}ms
            </p>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped lang="less">
.palette {
  position: fixed;
  inset: 0;
  z-index: @z-modal;

  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh @space-4 @space-4;
}

.palette__mask {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--wb-color-text-1) 32%, transparent);
  backdrop-filter: blur(3px);
}

.palette__panel {
  // 命令面板用强材质：它浮在所有内容之上，文字必须清晰
  .glass-tint-strong();

  position: relative;
  display: flex;
  flex-direction: column;

  width: 100%;
  max-width: 560px;
  max-height: 62vh;
  overflow: hidden;
  border-radius: var(--wb-radius-xl);
}

/* 头部只剩输入框本身（Esc 提示已融进框内），这里只负责留白与分隔线 */
.palette__head {
  flex: none;
  padding: @space-3;
  border-bottom: 1px solid var(--wb-glass-border-soft);
}

.palette__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: @space-2;
}

.palette__hint {
  padding: @space-5 @space-3;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--wb-color-text-3);
  text-align: center;
}

.palette__hint.is-error {
  color: var(--wb-color-danger);
}

.palette-item {
  display: flex;
  align-items: flex-start;
  gap: @space-2;
  width: 100%;

  padding: 9px 10px;
  border-radius: 12px;
  text-align: left;

  transition: background @dur-fast @ease-out;

  &:hover,
  &.is-active {
    background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
  }
}

.palette-item__ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 28px;
  height: 28px;
  border-radius: 9px;

  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
}

.palette-item__body {
  flex: 1;
  min-width: 0;
}

.palette-item__title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);

  .truncate();
}

.palette-item__excerpt {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);

  .clamp-lines(2);
}

.palette-item__type {
  flex: none;
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.palette__foot {
  padding: @space-2 @space-2 @space-1;
  font-size: 11px;
  color: var(--wb-color-text-3);
  text-align: center;
}
</style>
