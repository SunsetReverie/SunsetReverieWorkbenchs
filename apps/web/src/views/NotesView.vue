<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { formatNoteDate } from '@workbench/core';
import {
  WbButton,
  WbCard,
  WbContextMenu,
  WbEmpty,
  WbIcon,
  WbIconButton,
  WbInput,
  WbSkeleton,
  WbTag,
  confirmDialog,
  toast,
  type MenuItem,
  type Tone,
} from '@workbench/ui';
import { type Note, type NoteImportResult } from '@workbench/shared';
import { api, apiUrl } from '../api/client';
import EmojiPicker from '../components/EmojiPicker.vue';
import TagPicker from '../components/TagPicker.vue';
import { renderMarkdown } from '../lib/markdown';
import { useCodeCopy } from '../lib/useCodeCopy';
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

/** 阅读视图容器：代码块复制按钮的事件委托挂在这（见 lib/useCodeCopy.ts） */
const mdViewRef = ref<HTMLElement | null>(null);
useCodeCopy(mdViewRef);

/* ==================== 本地交互状态 ==================== */

/** 本地搜索词（防抖后交给 store） */
const keywordInput = ref('');

/** 左侧文章列表折叠态：收起后编辑区占满整行（仅宽屏生效，窄屏本就上下堆叠） */
const listCollapsed = ref(false);
let keywordTimer: number | null = null;

/**
 * 阅读 / 编辑模式。
 *
 * 默认**预览**（对齐设计稿：右侧是阅读视图，笔记页的主场景是「看」）；
 * 点头部的「编辑」按钮才进编辑器。新建笔记仍直接进编辑 ——
 * 点「新建」的人是想写，不是想看一篇空文章。
 */
const mode = ref<'edit' | 'preview'>('preview');

/** 标题输入（本地态，失焦提交，避免每敲一个字打一次接口） */
const titleInput = ref('');

/** 进入编辑模式（顺带同步标题输入框，防止拿到上一篇的残留） */
function enterEdit(): void {
  titleInput.value = store.active?.title ?? '';
  mode.value = 'edit';
}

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

// 切换笔记时同步标题输入框；模式回到预览 —— 换一篇继续读，
// 而不是落在一篇陌生笔记的编辑器里
watch(
  () => store.active?.id,
  () => {
    titleInput.value = store.active?.title ?? '';
    mode.value = 'preview';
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

/**
 * 导出一篇笔记为 .md（右键菜单用）。
 *
 * 仍走 <a download> 而不是 fetch + Blob（理由见模板里的历史说明）：
 * 临时 <a> 不挂在模板上，点完即弃。
 *
 * @param note 笔记
 */
function exportNote(note: Note): void {
  const anchor = document.createElement('a');
  anchor.href = apiUrl(`/notes/${note.id}/export`);
  anchor.download = '';
  anchor.click();
}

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

/**
 * 删除一篇笔记（右键菜单用；删的是当前打开的这篇时才自动补位）。
 *
 * @param note 笔记
 */
async function removeNote(note: Note): Promise<void> {
  const confirmed = await confirmDialog({
    title: '删除这篇笔记？',
    description: `「${note.title || '未命名笔记'}」将被删除。`,
    confirmText: '删除',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.remove(note.id);
    // 删的是正在看的这篇才需要补位，避免右侧空着；删别的篇不动当前视图
    if (store.active?.id === note.id) {
      const next = store.list.find((item) => item.id !== note.id);
      if (next) await store.open(next.id);
    }
    toast.success('已删除');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '删除失败');
  }
}

/* ==================== 列表右键菜单 ==================== */

/** 右键菜单实例（整个列表共用一个，与待办页同款做法） */
const noteMenuRef = ref<InstanceType<typeof WbContextMenu> | null>(null);

/** 最后一次打开菜单时针对的笔记（菜单关闭后保留，不清空） */
const noteMenuTarget = ref<Note | null>(null);

/** 菜单项随目标笔记动态变化（置顶文案随状态翻转） */
const noteMenuItems = computed<MenuItem[]>(() => {
  const note = noteMenuTarget.value;
  if (!note) return [];
  return [
    note.isPinned
      ? { key: 'unpin', label: '取消置顶', icon: 'star' }
      : { key: 'pin', label: '置顶', icon: 'star' },
    { key: 'export', label: '导出 .md', icon: 'download', dividerBefore: true },
    { key: 'delete', label: '删除', icon: 'trash', danger: true, dividerBefore: true },
  ];
});

/**
 * 列表上的右键：事件委托到行（data-note-id），在鼠标位置打开菜单。
 *
 * 委托而不是每行包一层：一个实例省掉几十个 Teleport（与待办页一致）。
 *
 * @param event 右键事件
 */
function onListContextmenu(event: MouseEvent): void {
  const row = (event.target as HTMLElement | null)?.closest('[data-note-id]');
  if (!row) return;

  const note = store.list.find((item) => item.id === row.getAttribute('data-note-id'));
  if (!note) return;

  // 拦掉浏览器原生菜单；空白处不拦（见待办页同款说明）
  event.preventDefault();

  // 先定目标再打开：items 按目标行计算，必须在菜单渲染前就位
  noteMenuTarget.value = note;
  void noteMenuRef.value?.open(event.clientX, event.clientY);
}

/**
 * 菜单选中分发。
 *
 * @param key 菜单项 key
 */
function onNoteMenuSelect(key: string): void {
  const note = noteMenuTarget.value;
  if (!note) return;

  if (key === 'pin' || key === 'unpin') void togglePin(note);
  else if (key === 'export') exportNote(note);
  else if (key === 'delete') void removeNote(note);
}

/* ==================== 编辑器工具栏 ==================== */

/** 编辑器实例（命令见 MarkdownEditor.vue 的 defineExpose） */
const editorRef = ref<InstanceType<typeof MarkdownEditor> | null>(null);

/**
 * 工具栏分发：把按钮 key 翻译成编辑器命令。
 *
 * @param action 工具栏动作
 */
function onToolbar(action: string): void {
  const editor = editorRef.value;
  if (!editor) return;

  switch (action) {
    case 'bold':
      editor.toggleWrap('**');
      break;
    case 'italic':
      editor.toggleWrap('*');
      break;
    case 'strike':
      editor.toggleWrap('~~');
      break;
    case 'inline-code':
      editor.toggleWrap('`');
      break;
    case 'heading':
      editor.toggleLinePrefix('## ');
      break;
    case 'quote':
      editor.toggleLinePrefix('> ');
      break;
    case 'ul':
      editor.toggleLinePrefix('- ');
      break;
    case 'ol':
      editor.toggleLinePrefix('1. ');
      break;
    case 'link':
      editor.toggleWrap('[', '](url)');
      break;
    case 'codeblock':
      editor.toggleWrap('```\n', '\n```');
      break;
    case 'task':
      editor.toggleLinePrefix('- [ ] ');
      break;
    case 'date':
      editor.insertText(formatNoteDate(new Date()));
      break;
    case 'hr':
      editor.insertText('\n---\n');
      break;
  }
}

/**
 * 表情选择 → 在光标处插入。
 *
 * 表情走编辑器的 insertText，而不是直接拼到 store.contentMd：
 * 前者可撤销，并复用已有的 800ms 防抖保存链路。
 *
 * @param emoji 选中的表情
 */
function onEmojiSelect(emoji: string): void {
  editorRef.value?.insertText(emoji);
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
 * 阅读视图顶部的「更新于 …」：近程用相对时间（设计稿的「10 分钟前」），
 * 超过一周退回日期 —— 「137 天前」没有「9月1日」好读。
 *
 * @param timestamp 时间戳
 * @returns 相对时间文案
 */
function formatRelative(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatDate(timestamp);
}

/*
 * 列表项的渐变色块（对齐设计稿 .ico-tile）：取标题首字 + 按笔记 id
 * 稳定散列到五组品牌邻近渐变。同一篇每次进来颜色一致，
 * 相邻项颜色错开，列表扫起来才有一排「彩色索引贴纸」的节奏。
 */
const TILE_GRADIENTS = [
  'linear-gradient(135deg, #b473ff, #8b5cf6)',
  'linear-gradient(135deg, #6d8bff, #5b6cff)',
  'linear-gradient(135deg, #2dd4bf, #0d9488)',
  'linear-gradient(135deg, #fbbf24, #f59e0b)',
  'linear-gradient(135deg, #ff7ab8, #ec4899)',
] as const;

/**
 * 色块背景：id 散列选一组渐变。
 *
 * @param note 笔记
 * @returns background 样式
 */
function tileStyle(note: Note): { background: string } {
  let hash = 0;
  for (const ch of note.id) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  // 取模结果必落在数组界内，`!` 安全
  return { background: TILE_GRADIENTS[hash % TILE_GRADIENTS.length]! };
}

/**
 * 色块字符：标题首字；空标题落「记」。
 *
 * @param note 笔记
 * @returns 展示字符
 */
function tileChar(note: Note): string {
  return note.title.trim().charAt(0) || '记';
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
        <WbIconButton
          :icon="listCollapsed ? 'chevron-right' : 'chevron-left'"
          :label="listCollapsed ? '展开文章列表' : '折叠文章列表'"
          :tooltip="listCollapsed ? '展开文章列表' : '折叠文章列表'"
          @click="listCollapsed = !listCollapsed"
        />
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

    <div class="notes__grid" :class="{ 'is-list-collapsed': listCollapsed }">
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

        <!-- 列表（右键菜单见 onListContextmenu：事件委托，整列表共用一个菜单实例） -->
        <div class="side-list no-scrollbar" @contextmenu="onListContextmenu">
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
            :data-note-id="note.id"
            @click="openNote(note)"
          >
            <!-- 渐变首字色块（设计稿 .ico-tile）：颜色按 id 稳定散列，见 tileStyle -->
            <span class="note-item__tile" :style="tileStyle(note)" aria-hidden="true">{{
              tileChar(note)
            }}</span>

            <span class="note-item__body">
              <span class="note-item__title">
                {{ note.title || '未命名笔记' }}
                <!-- 置顶标记从图标位挪到标题旁：图标位让给首字色块 -->
                <WbIcon v-if="note.isPinned" name="star" :size="11" class="note-item__pin" />
              </span>
              <span class="note-item__meta">
                {{ formatDate(note.updatedAt) }} · {{ formatWords(note.wordCount) }}
              </span>
            </span>
          </button>
        </div>

        <!-- 文件夹筛选沉底（设计稿顺序）：列表是主角，分类是「目录脚注」 -->
        <hr class="side-divider" />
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
          <!-- ==================== 阅读视图（默认，对齐设计稿 .note-view） ==================== -->
          <template v-if="mode === 'preview'">
            <!--
              顶行 = 标签 + 更新时间 + 编辑（对齐设计稿：设计稿顶行只有标签与时间。
              置顶 / 导出 / 删除收进列表右键菜单 —— 阅读视图只留一个动作入口）。

              标签在阅读视图是**纯展示**（readonly）：增删标签是编辑行为，
              收进编辑视图 —— 阅读时误触关闭钮不该变成一次数据变更。
            -->
            <div class="view-head">
              <TagPicker :tag-ids="store.active.tagIds" scope="note" readonly />
              <span class="view-head__time"
                >更新于 {{ formatRelative(store.active.updatedAt) }}</span
              >
              <WbButton size="sm" class="view-head__edit" @click="enterEdit">
                <template #icon><WbIcon name="edit" :size="13" /></template>
                编辑
              </WbButton>
            </div>

            <!-- 保存冲突在阅读态也要可见：内容可能是旧的，不能让人蒙在鼓里 -->
            <p
              v-if="store.saveState === 'conflict' || store.saveState === 'error'"
              class="editor-alert"
            >
              {{ store.saveError }}
            </p>

            <div class="view-body">
              <h1 class="view-title" :class="{ 'is-empty': !store.active.title }">
                {{ store.active.title || '未命名笔记' }}
              </h1>
              <!-- eslint-disable-next-line vue/no-v-html -- 渲染配置来自 lib/markdown.ts，已关闭 html 解析 -->
              <div ref="mdViewRef" class="md-view" v-html="previewHtml" />
            </div>
          </template>

          <!-- ==================== 编辑视图 ==================== -->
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
                <!-- 「完成」退回阅读视图：编辑是临时状态，读完即走。
                     置顶 / 导出 / 删除不在这里 —— 与阅读态一致，收进列表右键菜单 -->
                <WbButton size="sm" class="editor-done" @click="mode = 'preview'">
                  <template #icon><WbIcon name="check" :size="13" /></template>
                  完成
                </WbButton>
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
                scope="note"
                :disabled="store.saveState === 'conflict'"
                @update:tag-ids="onTagsChange"
              />
            </div>

            <!--
              工具栏：常用 Markdown 标记一键插入（命令实现见 MarkdownEditor 的
              toggleWrap / toggleLinePrefix）。放在正文区顶部 ——
              工具属于编辑器，不属于标题。
            -->
            <div class="editor-toolbar" role="toolbar" aria-label="Markdown 格式">
              <!-- tooltip 带 Markdown 语法示例：比单纯重复按钮名更有用 -->
              <WbIconButton
                icon="bold"
                label="加粗"
                tooltip="加粗 **文本**"
                size="sm"
                @click="onToolbar('bold')"
              />
              <WbIconButton
                icon="italic"
                label="斜体"
                tooltip="斜体 *文本*"
                size="sm"
                @click="onToolbar('italic')"
              />
              <WbIconButton
                icon="strikethrough"
                label="删除线"
                tooltip="删除线 ~~文本~~"
                size="sm"
                @click="onToolbar('strike')"
              />
              <WbIconButton
                icon="code"
                label="行内代码"
                tooltip="行内代码 `代码`"
                size="sm"
                @click="onToolbar('inline-code')"
              />
              <WbIconButton
                icon="heading"
                label="标题"
                tooltip="标题 ## 文字"
                size="sm"
                @click="onToolbar('heading')"
              />
              <WbIconButton
                icon="quote"
                label="引用"
                tooltip="引用 > 文字"
                size="sm"
                @click="onToolbar('quote')"
              />
              <WbIconButton
                icon="list-ul"
                label="无序列表"
                tooltip="无序列表 - 项目"
                size="sm"
                @click="onToolbar('ul')"
              />
              <WbIconButton
                icon="list-ol"
                label="有序列表"
                tooltip="有序列表 1. 项目"
                size="sm"
                @click="onToolbar('ol')"
              />
              <WbIconButton
                icon="link"
                label="链接"
                tooltip="链接 [文字](url)"
                size="sm"
                @click="onToolbar('link')"
              />
              <WbIconButton
                icon="braces"
                label="代码块"
                tooltip="代码块 ``` 围栏包裹"
                size="sm"
                @click="onToolbar('codeblock')"
              />
              <span class="editor-toolbar__sep" aria-hidden="true" />
              <WbIconButton
                icon="check"
                label="任务列表"
                tooltip="任务列表 - [ ] 项目"
                size="sm"
                @click="onToolbar('task')"
              />
              <WbIconButton
                icon="calendar"
                label="插入日期"
                tooltip="插入今天日期 YYYY-MM-DD"
                size="sm"
                @click="onToolbar('date')"
              />
              <WbIconButton
                icon="minus"
                label="分割线"
                tooltip="插入分割线 ---"
                size="sm"
                @click="onToolbar('hr')"
              />
              <EmojiPicker @select="onEmojiSelect" />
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
                ref="editorRef"
                :model-value="store.active.contentMd"
                aria-label="Markdown 正文"
                @update:model-value="onContentChange"
              />
            </div>
          </template>
        </template>
      </WbCard>
    </div>

    <!-- 列表右键菜单：整个列表共用一个实例（见 onListContextmenu） -->
    <WbContextMenu ref="noteMenuRef" :items="noteMenuItems" @select="onNoteMenuSelect" />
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

  /*
   * 列表折叠动画：grid 列宽与列间 gap 都可过渡（Chromium 107+）。
   * 折叠时两者一起归零，编辑区平滑占满整行，而不是硬切跳变。
   */
  transition:
    grid-template-columns 260ms cubic-bezier(0.4, 0, 0.2, 1),
    gap 260ms cubic-bezier(0.4, 0, 0.2, 1);

  &.is-list-collapsed {
    grid-template-columns: 0px minmax(0, 1fr);
    gap: 0;
  }
}

.notes__side {
  padding: @space-3;
  // 列表与编辑器各自内部滚动，整页不滚 —— 长列表下这样定位更稳
  height: calc(100vh - 210px);
  min-height: 420px;

  // 折叠时列宽归零：不裁剪的话搜索框等内容会从 0 宽卡片里溢出来
  min-width: 0;
  overflow: hidden;

  // 折叠时整卡淡出，避免 0 宽下边框挤出一条残影线
  opacity: 1;
  visibility: visible;
  transition:
    opacity 200ms ease,
    visibility 200ms;

  /*
   * WbCard 的默认插槽内容包在 .wb-card__body 里 —— 卡片根元素的直接子元素
   * 只有这一个 wrapper。布局写在根元素上（gap）或列表上（flex:1）都不会生效：
   * 前者是单子元素的 gap（无意义），后者的父级不是 flex 容器。
   * 症状就是「搜索框贴着列表、分类贴着列表而不沉底」。
   * flex 骨架必须落在 body 上。
   */
  :deep(.wb-card__body) {
    display: flex;
    flex-direction: column;
    gap: @space-3;
    height: 100%;
    min-height: 0;
  }
}

/* 折叠态：列表卡片整体退场（is-list-collapsed 挂在 .notes__grid 上） */
.notes__grid.is-list-collapsed .notes__side {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}

.notes__main {
  height: calc(100vh - 210px);
  min-height: 420px;
  overflow: hidden;

  /*
   * 与左栏同一个坑：WbCard 的插槽内容包在 .wb-card__body 里，
   * flex 骨架必须落在它身上 —— 否则 body 高度由内容撑开、超出卡片
   * 被 overflow:hidden 裁掉，正文区（flex:1 + overflow-y:auto）永远不滚动。
   */
  :deep(.wb-card__body) {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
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
  gap: 8px;

  /*
   * 预留 hover 右移的位移空间：列表项撑满内容区，右移 2px 会溢出
   * 滚动容器（选中项的贴边描边尤其明显）。留出 2px 后所有项的
   * 位移动画都能完整呈现，不再触发横向溢出/裁剪。
   */
  padding-right: 2px;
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
  gap: @space-3;
  width: 100%;

  padding: 11px 13px;
  border-radius: 15px;
  text-align: left;

  /* hover 动画对齐设计稿 .row:hover：右移 2px + 底色过渡 */
  transition:
    background @dur-base @ease-out,
    transform @dur-base @ease-out;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
    transform: translateX(2px);
  }
}

.note-item.is-active {
  /* 选中态：淡主色底 + 贴边描边；hover 右移与普通项一致
     （.side-list 已预留 2px 位移空间，描边不会再被推出容器） */
  background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 34%, transparent);
}

/* 渐变首字色块（设计稿 .ico-tile）：白字加粗压在渐变上，顶部 1px 内高光 */
.note-item__tile {
  display: grid;
  place-items: center;
  flex: none;

  width: 36px;
  height: 36px;
  border-radius: 12px;

  font-size: 12px;
  font-weight: 800;
  color: #fff;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
}

.note-item__pin {
  margin-left: 2px;
  color: var(--wb-color-warning);
  vertical-align: -1px;
}

.side-divider {
  flex: none;
  margin: @space-2 0;
  border: none;
  border-top: 1px solid var(--wb-glass-border-soft);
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

/* ---- 右栏 · 阅读视图（对齐设计稿 .note-view） ---- */

/* 顶行：标签在左、时间与操作在右；标签多时换行不挤压操作 */
.view-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: @space-2;

  flex: none;
  padding: @space-3 @space-4;
  border-bottom: 1px solid var(--wb-glass-border-soft);

  /*
   * 编辑按钮缩一档（sm 档 34px 是全站标准，但顶行旁边是 24px 高的标签
   * chips，显得笨重）。覆盖类直接写在组件根元素上，scoped 可命中；
   * 提一级特异性确保盖过 .wb-button--sm。
   */
  .view-head__edit {
    height: 28px;
    padding: 0 12px;
    font-size: 12px;
  }
}

/* 时间用 margin-left:auto 推到右侧（设计稿同款位置） */
.view-head__time {
  margin-left: auto;
  font-size: 12px;
  color: var(--wb-color-text-3);
}

/* 正文区：设计稿 .note-view 的 26/30 留白，整区滚动。
   滚动条隐藏但滚动保留 —— 文章是沉浸阅读场景，一根灰条常驻右侧
   破坏玻璃面板的完整性；滚轮 / 触控板 / 键盘照常工作 */
.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 30px;

  scrollbar-width: none; /* Firefox */

  &::-webkit-scrollbar {
    display: none; /* Chromium / WebKit（Electron 同源） */
  }
}

/* 文章标题（设计稿 .md h1）：标题在正文流里，而不是顶栏的输入框 */
.view-title {
  margin-bottom: 12px;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: 0.3px;
  color: var(--wb-color-text-1);

  &.is-empty {
    color: var(--wb-color-text-3);
    font-weight: 600;
  }
}

/* ---- 右栏 · 编辑视图 ---- */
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

  /* 「完成」缩一档，与阅读态的编辑按钮同款（28px，见 .view-head） */
  .editor-done {
    height: 28px;
    padding: 0 12px;
    font-size: 12px;
  }
}

/* 工具栏：一排小号图标按钮，贴在正文区顶部；左右与标题栏对齐（@space-4） */
.editor-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;

  flex: none;
  padding: 0 @space-4 10px;
}

/* 新插入动作与原有格式按钮之间做轻分隔，避免工具栏糊成一排 */
.editor-toolbar__sep {
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: var(--wb-color-border-neutral);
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

/* 标签行：左右与标题栏对齐（@space-4）；上下留白加大，不再贴着头部边框 */
.editor-tags {
  display: flex;
  align-items: center;
  gap: @space-2;

  flex: none;
  padding: @space-2 @space-4 8px;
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

/* ---- 预览排版（Markdown 渲染结果，对齐设计稿 .md） ---- */
/*
 * 元素排版来自 ui 的 `.markdown-body()`（注入，见 vite.config）——
 * 与工具箱的「Markdown 导出图片」共用同一份，两处的标题字号、
 * 引用条颜色才不会各走各的。这里只保留容器自己的字号与行高。
 */
.md-view {
  font-size: 14px;
  line-height: 1.8;
  color: var(--wb-color-text-2);

  .markdown-body();
}

/* ---- 窄屏：上下堆叠 ---- */
@media (max-width: 1023px) {
  .notes__grid {
    grid-template-columns: minmax(0, 1fr);
  }

  /* 窄屏本就上下堆叠，折叠无意义：强制恢复可见，避免按钮点了没反应的困惑 */
  .notes__grid.is-list-collapsed {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--wb-content-gap);
  }

  .notes__grid.is-list-collapsed .notes__side {
    opacity: 1;
    visibility: visible;
    pointer-events: auto;
  }

  .notes__side,
  .notes__main {
    height: auto;
    min-height: 320px;
    max-height: 60vh;
  }
}
</style>
