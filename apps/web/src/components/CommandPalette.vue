<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  WbIcon,
  WbInput,
  WbKbd,
  useFocusTrap,
  useScrollLock,
  useThemeStore,
  type IconName,
} from '@workbench/ui';
import {
  ACCENT_DESCRIPTORS,
  type SearchEntityType,
  type SearchHit,
  type SearchResult,
} from '@workbench/shared';
import { PALETTE_JUMP_ENTRIES } from '../constants/modules';
import { filterPaletteEntries, groupPaletteEntries } from '../lib/palette';
import { api } from '../api/client';

defineOptions({ name: 'CommandPalette' });

/**
 * 命令面板（⌘K 全局搜索）。
 *
 * 从「只有检索结果」扩展为三类条目共存：
 * - 跳转：从 NAV_SOURCE 派生，永远和侧栏菜单同源
 * - 操作：复用已有外观能力（主题切换、配色/图标风格切换）
 * - 搜索结果：仍走后端 FTS5，保留 200ms 防抖与竞态保护
 *
 * 三类条目先摊平成同一数组再做键盘导航，避免分组后 ↑↓ 在组间跳变。
 */

const emit = defineEmits<{
  /** 请求关闭 */
  close: [];
}>();

const router = useRouter();
const theme = useThemeStore();

const panelRef = ref<HTMLElement | null>(null);
const inputRef = ref<InstanceType<typeof WbInput> | null>(null);

const keyword = ref('');
const hits = ref<SearchHit[]>([]);
const tookMs = ref(0);
const searching = ref(false);
const error = ref<string | null>(null);

/** 当前高亮项下标（扁平可见项，不是单个分组内的下标） */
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

type PaletteGroupLabel = '跳转' | '操作' | '搜索结果';

interface PaletteItem {
  key: string;
  group: PaletteGroupLabel;
  icon: IconName;
  title: string;
  /** 短副标题，如「页面」「当前：极光」 */
  subtitle?: string;
  /** 检索摘要 */
  excerpt?: string;
  /** 右侧类型标记 */
  tag?: string;
  run: () => void;
}

interface PaletteGroup {
  label: string;
  items: PaletteItem[];
}

const currentAccentLabel = computed(
  () => ACCENT_DESCRIPTORS.find((item) => item.key === theme.accent)?.label ?? '极光',
);

/** 跳转项：与侧栏、快捷入口共用同一份模块注册表 */
const JUMP_ITEMS: PaletteItem[] = PALETTE_JUMP_ENTRIES.map((entry) => ({
  key: entry.key,
  group: '跳转',
  icon: entry.icon,
  title: entry.title,
  subtitle: entry.subtitle,
  run: () => {
    void router.push(entry.to);
  },
}));

/** 循环配色：图标颜色由 accent 决定，这里就是截图里的「图标风格」 */
function cycleAccent(): void {
  const index = ACCENT_DESCRIPTORS.findIndex((item) => item.key === theme.accent);
  const next = ACCENT_DESCRIPTORS[(index + 1) % ACCENT_DESCRIPTORS.length];
  if (next) theme.setAccent(next.key);
}

const ACTION_ITEMS = computed<PaletteItem[]>(() => [
  {
    key: 'action-theme',
    group: '操作',
    icon: theme.isDark ? 'moon' : 'sun',
    title: '切换主题',
    subtitle: `当前：${theme.isDark ? '深色' : '浅色'}`,
    tag: '操作',
    run: () => theme.toggleTheme(),
  },
  {
    key: 'action-icon-style',
    group: '操作',
    icon: 'palette',
    title: '切换图标风格',
    subtitle: `当前：${currentAccentLabel.value}`,
    tag: '操作',
    run: cycleAccent,
  },
]);

/**
 * 打开某条搜索结果。
 *
 * 笔记有 `?id=` 可直达；其余类型先落到列表页，并带上短语预筛。
 * 目标页会在挂载时读取 `?q=`，所以不再是「看起来筛选了其实没筛」。
 */
function openHit(hit: SearchHit): void {
  if (hit.type === 'note') {
    void router.push({ name: 'notes', query: { id: hit.id } });
  } else if (hit.type === 'todo') {
    void router.push({ name: 'todos', query: { q: hit.title } });
  } else if (hit.type === 'bookmark') {
    void router.push({ name: 'bookmarks', query: { q: hit.title } });
  } else if (hit.type === 'file') {
    void router.push({ name: 'files', query: { q: hit.title } });
  } else {
    return;
  }
  emit('close');
}

const HIT_ITEMS = computed<PaletteItem[]>(() =>
  hits.value.map((hit) => ({
    key: `hit-${hit.type}-${hit.id}`,
    group: '搜索结果',
    icon: TYPE_ICON[hit.type],
    title: hit.title,
    excerpt: hit.excerpt,
    tag: TYPE_LABEL[hit.type],
    run: () => openHit(hit),
  })),
);

/** 当前输入的小写词；命令项本地按标题/副标题过滤，结果项由后端过滤 */
const queryText = computed(() => keyword.value.trim().toLowerCase());

const COMMAND_ITEMS = computed<PaletteItem[]>(() =>
  filterPaletteEntries([...JUMP_ITEMS, ...ACTION_ITEMS.value], queryText.value),
);

const GROUPS = computed<PaletteGroup[]>(() =>
  groupPaletteEntries([...COMMAND_ITEMS.value, ...HIT_ITEMS.value]),
);

/** 所有可见项摊平，供键盘导航与高亮使用 */
const FLAT_ITEMS = computed(() => GROUPS.value.flatMap((group) => group.items));
const INDEX_BY_KEY = computed(
  () => new Map(FLAT_ITEMS.value.map((item, index) => [item.key, index])),
);
const hasItems = computed(() => FLAT_ITEMS.value.length > 0);
const safeIndex = computed(() =>
  Math.min(activeIndex.value, Math.max(0, FLAT_ITEMS.value.length - 1)),
);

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
    activeIndex.value = 0;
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

/** 执行当前高亮项并关闭面板 */
function activate(item: PaletteItem): void {
  item.run();
  emit('close');
}

/** 键盘导航。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
    return;
  }

  if (!hasItems.value) return;

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = (safeIndex.value + 1) % FLAT_ITEMS.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = (safeIndex.value - 1 + FLAT_ITEMS.value.length) % FLAT_ITEMS.value.length;
  } else if (event.key === 'Enter') {
    event.preventDefault();
    const item = FLAT_ITEMS.value[safeIndex.value];
    if (item) activate(item);
  }
}

/** 悬停时同步高亮，保证鼠标与键盘不打架 */
watch(activeIndex, () => {
  const el = panelRef.value?.querySelector<HTMLElement>('.palette-item.is-active');
  el?.scrollIntoView({ block: 'nearest' });
});

// 输入防抖：200ms。本地 FTS5 检索在毫秒级，没必要等太久
watch(keyword, (value) => {
  activeIndex.value = 0;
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
            placeholder="搜索页面、操作或内容…"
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

          <template v-else-if="hasItems">
            <section v-for="group in GROUPS" :key="group.label" class="palette__group">
              <h3 class="palette__group-label">{{ group.label }}</h3>

              <button
                v-for="item in group.items"
                :key="item.key"
                class="palette-item"
                :class="{ 'is-active': INDEX_BY_KEY.get(item.key) === safeIndex }"
                type="button"
                @click="activate(item)"
                @mouseenter="activeIndex = INDEX_BY_KEY.get(item.key) ?? 0"
              >
                <span class="palette-item__ico">
                  <WbIcon :name="item.icon" :size="15" />
                </span>

                <span class="palette-item__body">
                  <span class="palette-item__title">{{ item.title }}</span>
                  <span v-if="item.excerpt" class="palette-item__excerpt">{{ item.excerpt }}</span>
                  <span v-else-if="item.subtitle" class="palette-item__subtitle">
                    {{ item.subtitle }}
                  </span>
                </span>

                <span v-if="item.tag" class="palette-item__type">{{ item.tag }}</span>
              </button>
            </section>

            <p v-if="searching" class="palette__hint palette__hint--inline">搜索中…</p>
            <p class="palette__foot">
              ↑↓ 选择 · ↩ 打开 · Esc 关闭<span v-if="keyword.trim()">
                · 本地检索耗时 {{ tookMs }}ms</span
              >
            </p>
          </template>

          <p v-else-if="searching" class="palette__hint">搜索中…</p>

          <p v-else-if="keyword.trim()" class="palette__hint">
            没有匹配结果。换个关键词，或确认内容确实已保存。
          </p>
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

.palette__group + .palette__group {
  margin-top: @space-2;
}

.palette__group-label {
  margin: 0;
  padding: 4px 10px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--wb-color-text-3);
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

.palette__hint--inline {
  padding: @space-2 @space-3;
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

.palette-item__subtitle {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);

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
