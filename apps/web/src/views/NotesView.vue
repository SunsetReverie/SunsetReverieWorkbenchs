<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import {
  WbButton,
  WbCard,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbSegmented,
  WbSkeleton,
  WbTag,
  confirmDialog,
  toast,
  type Tone,
} from '@workbench/ui';
import { API_PREFIX, type Note, type NoteImportResult } from '@workbench/shared';
import { api } from '../api/client';
import TagPicker from '../components/TagPicker.vue';
import { renderMarkdown } from '../lib/markdown';
/**
 * 编辑器**异步加载**。
 *
 * CodeMirror 的核心（`@codemirror/view` 一家就有未压缩 492 kB）远超这个页面
 * 其余部分的总和，而它在**没选中任何笔记时根本用不到** ——
 * 进笔记页最常见的动作是先浏览列表。
 *
 * 静态导入会把编辑器与列表打进同一个路由 chunk：为了看列表，
 * 浏览器要先解析完整个 CodeMirror。拆开之后 /notes 的入口 chunk
 * 只剩列表与 store 的逻辑，编辑器按需拉取。
 */
const MarkdownEditor = defineAsyncComponent(() => import('../components/MarkdownEditor.vue'));
import { useNotesStore } from '../stores/notes';

const store = useNotesStore();
const route = useRoute();

/* ==================== Markdown 渲染 ==================== */

/**
 * 渲染预览 HTML。
 *
 * 配置来自 `lib/markdown.ts` —— **不在本文件里 `new MarkdownIt()`**。
 * 理由见那个文件的说明：笔记与 AI 对话共用一份配置，
 * 才能保证「收紧 `html: false`」对所有渲染点同时生效。
 * 那里是唯一一处能决定「要不要允许原始 HTML」的地方。
 */
const previewHtml = computed(() => (store.active ? renderMarkdown(store.active.contentMd) : ''));

/* ==================== 本地交互状态 ==================== */

/** 本地搜索词（防抖后交给 store） */
const keywordInput = ref('');
let keywordTimer: number | null = null;

/** 编辑 / 预览 */
const mode = ref<'edit' | 'preview'>('edit');

/** 编辑模式选项 */
const MODE_OPTIONS = [
  { value: 'edit', label: '编辑' },
  { value: 'preview', label: '预览' },
];

/** 标题输入（本地态，失焦提交，避免每敲一个字打一次接口） */
const titleInput = ref('');

/* ==================== 派生数据 ==================== */

/** 保存状态文案与色调 */
const saveIndicator = computed<{ label: string; tone: Tone } | null>(() => {
  switch (store.saveState) {
    case 'dirty':
      return { label: '未保存', tone: 'orange' };
    case 'saving':
      return { label: '保存中…', tone: 'default' };
    case 'saved':
      return { label: '已保存', tone: 'green' };
    case 'conflict':
      return { label: '保存冲突', tone: 'red' };
    case 'error':
      return { label: '保存失败', tone: 'red' };
    default:
      return null;
  }
});

/** 文件夹筛选项（含「全部」与「未归类」） */
const folderOptions = computed(() => [
  { key: null as string | null, name: '全部', count: store.total },
  ...store.folders.map((folder) => ({
    key: folder.id as string | null,
    name: folder.name,
    count: folder.noteCount,
  })),
  { key: 'root' as string | null, name: '未归类', count: store.unfiledCount },
]);

/* ==================== 生命周期 ==================== */

onMounted(async () => {
  await store.refresh();

  /*
   * `?new=1`：从别处（仪表盘的「快速笔记」）跳过来时直接新建一篇。
   * 只跳转到列表页而不新建，会让「快速笔记」这个按钮名不副实 ——
   * 用户点它是想立刻开始写。
   */
  if (route.query.new === '1') {
    void createNote();
    return;
  }

  // 优先打开 URL 指定的笔记（命令面板搜到后跳过来会带 ?id=），
  // 否则默认打开第一篇，避免右侧一直是空白
  const targetId = typeof route.query.id === 'string' ? route.query.id : '';
  if (targetId) {
    await store.open(targetId);
  } else {
    const first = store.list[0];
    if (first) await store.open(first.id);
  }
  titleInput.value = store.active?.title ?? '';
});

// 已经是笔记页时再从命令面板跳一篇：路由 query 变化也要响应
watch(
  () => route.query.id,
  async (id) => {
    if (typeof id === 'string' && id && id !== store.active?.id) await store.open(id);
  },
);

onBeforeUnmount(() => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
});

// 切换笔记时同步标题输入框
watch(
  () => store.active?.id,
  () => {
    titleInput.value = store.active?.title ?? '';
    mode.value = 'edit';
  },
);

// 搜索防抖：停止输入 300ms 后查询
watch(keywordInput, (value) => {
  if (keywordTimer !== null) window.clearTimeout(keywordTimer);
  keywordTimer = window.setTimeout(() => void store.setKeyword(value.trim()), 300);
});

/* ==================== 交互 ==================== */

/**
 * 打开一篇笔记。
 *
 * 若当前有未保存内容，先落盘再切换 —— 否则防抖计时器会把上一篇的正文
 * 写进新打开的这一篇。
 *
 * @param note 列表项
 */
async function openNote(note: Note): Promise<void> {
  if (store.active?.id === note.id) return;

  if (store.saveState === 'dirty' && store.active) {
    await store.saveNow({ contentMd: store.active.contentMd });
  }

  await store.open(note.id);
}

/* ==================== 导入 / 导出 ==================== */

/** 隐藏的文件选择器（导入按钮触发它） */
const importInput = ref<HTMLInputElement | null>(null);
const importing = ref(false);

/** 打开文件选择器 */
function pickImport(): void {
  importInput.value?.click();
}

/**
 * 导入选中的 `.md` 文件。
 *
 * ## 两个必须处理的细节
 *
 * 1. **立刻清空 input 的值**。不清空的话，连续选同一个文件不会触发
 *    `change` —— 而「改完再导一次」正是最常见的用法，
 *    症状是「点了没反应」。
 * 2. **按文件展示结果**。批量导入里「一个文件坏了」是常态，
 *    统一报一句「导入失败」会让人不知道是哪个文件、也不知道
 *    其余的有没有进来。
 *
 * @param event 文件选择事件
 */
async function onImportPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);

  // 先清空再干活：见上方说明
  input.value = '';

  if (files.length === 0) return;

  importing.value = true;

  try {
    const form = new FormData();
    for (const file of files) form.append('files', file);

    // 导入到当前所在的文件夹（「未归类」时不传，落在未归类里）
    const folderId =
      typeof store.folderFilter === 'string' && store.folderFilter !== 'root'
        ? store.folderFilter
        : undefined;

    const result = await api.postForm<NoteImportResult>(
      `/notes/import${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`,
      form,
    );

    if (result.imported.length > 0) {
      toast.success(`已导入 ${result.imported.length} 篇笔记`);
      await store.refresh();

      // 直接打开第一篇：导入完还得自己去列表里找是多余的
      const first = result.imported[0];
      if (first) await store.open(first.id);
    }

    if (result.skipped.length > 0) {
      // 跳过是中性信息（文件是好的，只是没内容），不该用错误样式
      toast.info(`${result.skipped.length} 个文件没有正文内容，已跳过`);
    }

    if (result.errors.length > 0) {
      const first = result.errors[0];
      const more = result.errors.length > 1 ? `（共 ${result.errors.length} 个）` : '';
      toast.error(`${first?.name}：${first?.reason}${more}`);
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导入失败');
  } finally {
    importing.value = false;
  }
}

/**
 * 标签变化 → 立刻保存。
 *
 * 走 store 的 `saveTags`（**不防抖**）：点击标签是离散的主动操作，
 * 不该像打字那样被合并延迟；而那条防抖链路只提交正文，
 * 标签挂上去也不会被发出去。
 *
 * @param tagIds 新的标签 id 列表
 */
async function onTagsChange(tagIds: string[]): Promise<void> {
  try {
    await store.saveTags(tagIds);
    if (store.saveState !== 'saved') toast.error(store.saveError ?? '标签保存失败');
  } catch {
    toast.error('标签保存失败');
  }
}

/** 导出当前笔记的下载链接 */
const exportHref = computed(() =>
  store.active ? `${API_PREFIX}/notes/${store.active.id}/export` : '',
);

/** 新建笔记 */
async function createNote(): Promise<void> {
  try {
    await store.create({
      title: '',
      folderId:
        typeof store.folderFilter === 'string' && store.folderFilter !== 'root'
          ? store.folderFilter
          : null,
    });
    mode.value = 'edit';
    toast.success('已新建笔记');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '新建失败');
  }
}

/**
 * 提交标题。
 *
 * 失焦才提交：标题是「改完就走」的字段，逐字提交会产生大量请求。
 */
async function commitTitle(): Promise<void> {
  const current = store.active;
  if (!current) return;

  const next = titleInput.value.trim();
  if (next === current.title) return;

  await store.renameActive(next);
  if (store.saveState === 'conflict') toast.error(store.saveError ?? '保存冲突');
}

/**
 * 切换置顶。
 *
 * @param note 笔记
 */
async function togglePin(note: Note): Promise<void> {
  try {
    await store.togglePin(note.id);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '操作失败');
  }
}

/** 删除当前笔记 */
async function removeActive(): Promise<void> {
  const current = store.active;
  if (!current) return;

  const confirmed = await confirmDialog({
    title: '删除这篇笔记？',
    description: `「${current.title || '未命名笔记'}」将被删除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(current.id);
    // 删完自动打开下一篇，避免右侧空着
    const next = store.list[0];
    if (next) await store.open(next.id);
    toast.success('已删除');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/**
 * 正文变化 → 交给 store 防抖保存。
 *
 * @param value 新的正文
 */
function onContentChange(value: string): void {
  store.patchLocal({ contentMd: value });
}

/**
 * 列表项的时间展示。
 *
 * @param timestamp 时间戳
 * @returns 「9月16日」形态
 */
function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/**
 * 字数展示（超过 1000 显示 1.2k）。
 *
 * @param count 字数
 * @returns 展示文案
 */
function formatWords(count: number): string {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k 字` : `${count} 字`;
}
</script>

<template>
  <div class="notes">
    <header class="page-head">
      <div>
        <h1 class="page-title">笔记文档</h1>
        <p class="page-sub">Markdown 编辑 · 全文搜索 · 标签管理</p>
      </div>
      <div class="page-head__actions">
        <WbButton variant="ghost" :disabled="importing" @click="pickImport">
          <template #icon><WbIcon name="upload" :size="15" /></template>
          {{ importing ? '导入中…' : '导入 .md' }}
        </WbButton>
        <WbButton @click="createNote">
          <template #icon><WbIcon name="plus" :size="15" /></template>
          新建笔记
        </WbButton>
      </div>

      <!--
        隐藏的文件选择器。`accept` 不写 `.md` 之外的类型，但服务端仍会
        逐个校验（`accept` 只是选择器上的提示，用户可以切成「所有文件」）。
      -->
      <input
        ref="importInput"
        class="import-input"
        type="file"
        multiple
        accept=".md,.markdown,.txt,text/markdown"
        @change="onImportPicked"
      />
    </header>

    <div class="notes__grid">
      <!-- ==================== 左：列表 ==================== -->
      <WbCard class="notes__side" flush>
        <div class="side-search">
          <WbInput
            v-model="keywordInput"
            icon="search"
            size="sm"
            placeholder="搜索标题或正文"
            aria-label="筛选笔记"
            clearable
          />
        </div>

        <!-- 文件夹筛选 -->
        <div class="folder-row">
          <button
            v-for="option in folderOptions"
            :key="option.key ?? 'all'"
            class="folder-chip"
            :class="{ 'is-active': store.folderFilter === option.key }"
            type="button"
            @click="store.setFolderFilter(option.key)"
          >
            {{ option.name }}
            <span class="folder-chip__count">{{ option.count }}</span>
          </button>
        </div>

        <!-- 列表 -->
        <div class="side-list">
          <WbSkeleton
            v-if="store.loading && store.list.length === 0"
            variant="rect"
            width="100%"
            :height="54"
          />

          <p v-else-if="store.list.length === 0" class="side-empty">
            {{ store.hasFilter ? '没有符合条件的笔记' : '还没有笔记，点右上角新建' }}
          </p>

          <button
            v-for="note in store.list"
            :key="note.id"
            class="note-item"
            :class="{ 'is-active': store.active?.id === note.id }"
            type="button"
            @click="openNote(note)"
          >
            <span class="note-item__ico">
              <WbIcon :name="note.isPinned ? 'star' : 'note'" :size="16" />
            </span>

            <span class="note-item__body">
              <span class="note-item__title">{{ note.title || '未命名笔记' }}</span>
              <span class="note-item__meta">
                {{ formatDate(note.updatedAt) }} · {{ formatWords(note.wordCount) }}
              </span>
            </span>
          </button>
        </div>
      </WbCard>

      <!-- ==================== 右：编辑器 / 预览 ==================== -->
      <WbCard class="notes__main" flush>
        <WbSkeleton v-if="store.activeLoading" variant="rect" width="100%" height="100%" />

        <WbEmpty
          v-else-if="!store.active"
          icon="note"
          title="没有打开的笔记"
          description="从左侧选择一篇，或新建一篇开始记录。"
        >
          <WbButton size="sm" @click="createNote">新建笔记</WbButton>
        </WbEmpty>

        <template v-else>
          <div class="editor-head">
            <input
              v-model="titleInput"
              class="editor-title"
              placeholder="未命名笔记"
              aria-label="笔记标题"
              @blur="commitTitle"
              @keyup.enter="($event.target as HTMLInputElement).blur()"
            />

            <div class="editor-head__actions">
              <WbTag v-if="saveIndicator" size="sm" :tone="saveIndicator.tone">
                {{ saveIndicator.label }}
              </WbTag>
              <WbSegmented v-model="mode" :options="MODE_OPTIONS" size="sm" aria-label="编辑模式" />
              <WbIconButton
                :icon="store.active.isPinned ? 'star' : 'star'"
                :active="store.active.isPinned"
                :label="store.active.isPinned ? '取消置顶' : '置顶'"
                @click="togglePin(store.active)"
              />
              <!--
                导出用 <a download> 而不是 fetch + Blob：
                cookie 会跟着导航发出去，而 Blob 方案还得自己处理文件名。
                服务端会带 Content-Disposition: attachment，浏览器直接下载。
              -->
              <a class="editor-head__icon" :href="exportHref" download aria-label="导出为 .md">
                <WbIcon name="download" :size="15" />
              </a>
              <WbIconButton icon="trash" label="删除笔记" @click="removeActive" />
            </div>
          </div>

          <!--
            标签行。
            位置在标题栏之下、正文之上：标签是对**整篇笔记**的分类，
            放进正文区会让人以为它是正文的一部分。
          -->
          <div class="editor-tags">
            <TagPicker
              :tag-ids="store.active.tagIds"
              :disabled="store.saveState === 'conflict'"
              @update:tag-ids="onTagsChange"
            />
          </div>

          <!-- 保存冲突：明确提示而不是静默覆盖 -->
          <p
            v-if="store.saveState === 'conflict' || store.saveState === 'error'"
            class="editor-alert"
          >
            {{ store.saveError }}
          </p>

          <div class="editor-body">
            <MarkdownEditor
              v-if="mode === 'edit'"
              :model-value="store.active.contentMd"
              aria-label="Markdown 正文"
              @update:model-value="onContentChange"
            />
            <!-- eslint-disable-next-line vue/no-v-html -- 渲染配置来自 lib/markdown.ts，已关闭 html 解析 -->
            <div v-else class="md-view" v-html="previewHtml" />
          </div>
        </template>
      </WbCard>
    </div>
  </div>
</template>

<style scoped lang="less">
.notes {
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

/* ---- 两栏 ---- */
.notes__grid {
  display: grid;
  // minmax(0, …) 而非裸 fr：长标题会把列撑破（见陷阱清单）
  grid-template-columns: 300px minmax(0, 1fr);
  gap: var(--wb-content-gap);
  align-items: start;
}

.notes__side {
  display: flex;
  flex-direction: column;
  gap: @space-3;
  padding: @space-3;
  // 列表与编辑器各自内部滚动，整页不滚 —— 长列表下这样定位更稳
  height: calc(100vh - 210px);
  min-height: 420px;
}

.notes__main {
  display: flex;
  flex-direction: column;
  height: calc(100vh - 210px);
  min-height: 420px;
  overflow: hidden;
}

/* ---- 左栏 ---- */
.side-search {
  flex: none;
}

.folder-row {
  display: flex;
  gap: 5px;
  overflow-x: auto;
  flex: none;
  padding-bottom: 2px;
}

.folder-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;

  height: 26px;
  padding: 0 10px;
  border-radius: @radius-pill;

  font-size: 12px;
  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.folder-chip.is-active {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
}

.folder-chip__count {
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.side-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;

  display: flex;
  flex-direction: column;
  gap: 3px;
}

.side-empty {
  padding: @space-5 @space-2;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
  text-align: center;
}

/* 列表项用半透明底而不是玻璃：滚动容器里的玻璃会明显掉帧（设计系统 §5.4） */
.note-item {
  display: flex;
  align-items: flex-start;
  gap: @space-2;
  width: 100%;

  padding: 8px 9px;
  border-radius: 12px;
  text-align: left;

  transition: background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  }
}

.note-item.is-active {
  background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 34%, transparent);
}

.note-item__ico {
  display: grid;
  place-items: center;
  flex: none;

  width: 30px;
  height: 30px;
  border-radius: 10px;

  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 12%, transparent);
}

.note-item__body {
  flex: 1;
  min-width: 0;
}

.note-item__title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);

  .truncate();
}

.note-item__meta {
  display: block;
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* ---- 右栏 ---- */
.editor-head {
  display: flex;
  align-items: center;
  gap: @space-3;
  flex: none;

  padding: @space-3 @space-4;
  border-bottom: 1px solid var(--wb-glass-border-soft);
}

.editor-title {
  flex: 1;
  min-width: 0;

  font-size: 16px;
  font-weight: 700;
  color: var(--wb-color-text-1);
  background: transparent;
  border: none;

  &::placeholder {
    color: var(--wb-color-text-3);
  }
}

.editor-head__actions {
  display: flex;
  align-items: center;
  gap: @space-2;
  flex: none;
}

/* 导出按钮是个 <a>（见模板里的说明），外观要与旁边的图标按钮一致 */
.editor-head__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;

  width: 30px;
  height: 30px;
  border-radius: @radius-sm;

  color: var(--wb-color-text-2);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

/* 文件选择器只作为「触发器」存在，不显示 */
.import-input {
  display: none;
}

.page-head__actions {
  display: flex;
  align-items: center;
  gap: @space-2;
}

/* 标签行：留白比正文紧、比标题松，视觉上属于「元信息」那一层 */
.editor-tags {
  display: flex;
  align-items: center;
  gap: @space-2;

  flex: none;
  padding: 0 2px 6px;
}

.editor-alert {
  flex: none;
  padding: 8px @space-4;
  font-size: 12px;
  color: var(--wb-color-danger);
  background: color-mix(in srgb, var(--wb-color-danger) 10%, transparent);
}

.editor-body {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: @space-3 @space-4;
}

/* ---- 预览排版（Markdown 渲染结果） ---- */
.md-view {
  height: 100%;
  overflow-y: auto;

  font-size: 13.5px;
  line-height: 1.8;
  color: var(--wb-color-text-2);

  :deep(h1),
  :deep(h2),
  :deep(h3) {
    margin: 1.2em 0 0.5em;
    font-weight: 700;
    color: var(--wb-color-text-1);
  }

  :deep(h1) {
    font-size: 1.5em;
  }
  :deep(h2) {
    font-size: 1.28em;
  }
  :deep(h3) {
    font-size: 1.12em;
  }

  :deep(p) {
    margin: 0.6em 0;
  }

  :deep(a) {
    color: var(--wb-color-primary);
  }

  :deep(ul),
  :deep(ol) {
    margin: 0.6em 0;
    padding-left: 1.4em;
  }

  :deep(li) {
    list-style: disc;
  }

  :deep(ol li) {
    list-style: decimal;
  }

  :deep(blockquote) {
    margin: 0.8em 0;
    padding: 4px 0 4px 12px;
    color: var(--wb-color-text-3);
    border-left: 3px solid color-mix(in srgb, var(--wb-color-primary) 40%, transparent);
  }

  :deep(code) {
    padding: 1px 5px;
    border-radius: 6px;
    font-size: 0.92em;
    color: var(--wb-color-primary-2);
    background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
  }

  :deep(pre) {
    margin: 0.8em 0;
    padding: @space-3;
    border-radius: 12px;
    overflow-x: auto;
    background: color-mix(in srgb, var(--wb-color-text-1) 8%, transparent);
  }

  :deep(pre code) {
    padding: 0;
    background: none;
    color: var(--wb-color-text-1);
  }

  :deep(table) {
    width: 100%;
    margin: 0.8em 0;
    border-collapse: collapse;
  }

  :deep(th),
  :deep(td) {
    padding: 6px 10px;
    text-align: left;
    border: 1px solid var(--wb-glass-border-soft);
  }

  :deep(hr) {
    margin: 1.2em 0;
    border: none;
    border-top: 1px solid var(--wb-glass-border-soft);
  }
}

/* ---- 窄屏：上下堆叠 ---- */
@media (max-width: 1023px) {
  .notes__grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .notes__side,
  .notes__main {
    height: auto;
    min-height: 320px;
    max-height: 60vh;
  }
}
</style>
