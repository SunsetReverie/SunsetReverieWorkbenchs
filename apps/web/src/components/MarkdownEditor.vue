<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { bracketMatching, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { tags } from '@lezer/highlight';
import { insertTextAtSelection } from '@workbench/core';
import { useThemeStore } from '@workbench/ui';

defineOptions({ name: 'MarkdownEditor' });

/**
 * Markdown 编辑器（CodeMirror 6）。
 *
 * 为什么不用 Vditor 之类的开箱即用方案：它们自带工具栏与主题体系，
 * 要盖成设计稿的玻璃拟态成本很高，且体积大。CodeMirror 只提供「编辑能力」，
 * 外观完全由我们控制 —— 这里所有颜色都取 `--wb-*` token，
 * 因此换配色、切亮暗都不需要重建编辑器。
 */

const props = defineProps<{
  /** 正文（Markdown） */
  modelValue: string;
  /** 只读 */
  readonly?: boolean;
  /** 无障碍标签 */
  ariaLabel?: string;
}>();

const emit = defineEmits<{
  /** 正文变化 */
  'update:modelValue': [value: string];
}>();

const theme = useThemeStore();
const hostRef = ref<HTMLElement | null>(null);

/** 编辑器实例 */
let view: EditorView | null = null;

/** 主题隔舱：亮暗切换时只需 reconfigure，不必销毁重建（避免丢滚动位置） */
const themeCompartment = new Compartment();

/**
 * 编辑器外观。
 *
 * 全部使用 `--wb-*` token：配色与亮暗由 CSS 变量承载，
 * 切换时浏览器直接重算，JS 只负责通知 CodeMirror「暗色了」。
 */
function createTheme(): ReturnType<typeof EditorView.theme> {
  return EditorView.theme({
    '&': {
      height: '100%',
      fontSize: '13.5px',
      color: 'var(--wb-color-text-1)',
      backgroundColor: 'transparent',
    },
    '.cm-scroller': {
      fontFamily: 'var(--wb-font-family)',
      lineHeight: '1.75',
      padding: '4px 0',
    },
    '.cm-content': { caretColor: 'var(--wb-color-primary)' },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      border: 'none',
      color: 'var(--wb-color-text-3)',
    },
    // 选区跟随强调色
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'color-mix(in srgb, var(--wb-color-primary) 22%, transparent)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--wb-color-primary)' },
  });
}

/** 语法高亮：取语义 token，保证亮暗两种主题下都可读 */
const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, color: 'var(--wb-color-text-1)', fontWeight: '700', fontSize: '1.5em' },
  { tag: tags.heading2, color: 'var(--wb-color-text-1)', fontWeight: '700', fontSize: '1.28em' },
  { tag: tags.heading3, color: 'var(--wb-color-text-1)', fontWeight: '700', fontSize: '1.12em' },
  {
    tag: [tags.heading4, tags.heading5, tags.heading6],
    color: 'var(--wb-color-text-1)',
    fontWeight: '600',
  },
  { tag: tags.strong, color: 'var(--wb-color-text-1)', fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--wb-color-primary)' },
  { tag: [tags.url, tags.monospace], color: 'var(--wb-color-primary-2)' },
  { tag: tags.quote, color: 'var(--wb-color-text-3)', fontStyle: 'italic' },
  { tag: tags.list, color: 'var(--wb-color-primary)' },
  { tag: tags.comment, color: 'var(--wb-color-text-3)' },
]);

/**
 * 组装扩展。
 *
 * ## 为什么不用 `basicSetup`
 *
 * `basicSetup`（来自元包 `codemirror`）一次性装上自动补全、lint、搜索面板、
 * 代码折叠等全部能力，而这个页面是**写笔记**：
 *
 * | 被去掉的 | 为什么 |
 * | -------- | ------ |
 * | 自动补全 / 括号自动闭合 | 没有注册任何补全源，补全 UI 是纯负担 |
 * | lint 框架 | 没有注册任何 linter |
 * | 搜索面板 | 编辑器渲染成 DOM，**浏览器自带的 Ctrl+F 本来就能搜** |
 * | 代码折叠（折叠槽） | 笔记不做折叠；折叠槽还占一行视觉宽度 |
 * | 高亮当前行 | 本文件的主题把 `.cm-activeLine` 设成了透明 —— 装上了也看不见 |
 * | 矩形选区 / 十字准星 | 面向代码列编辑，写笔记用不到 |
 * | `indentOnInput` | 面向编程语言缩进 |
 *
 * 保留的是真正用得上的：行号、历史（撤销/重做）、括号匹配、选区绘制、
 * 拖放光标、特殊字符可视化，以及 `markdown()` 自带的键位 ——
 * 后者提供**回车续行列表、退格删标记**，对写笔记是刚需。
 *
 * 代价：输入 `(` 不再自动补上 `)`。考虑到它换来的是整个补全包的体积，
 * 这个交换是划算的。
 *
 * @returns 扩展列表
 */
function createExtensions(): Extension[] {
  return [
    lineNumbers(),
    // 把不可见字符画出来：复制粘贴进来的零宽字符不再神秘消失
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    bracketMatching(),
    keymap.of([...defaultKeymap, ...historyKeymap]),
    markdown(),
    // 长段落必须自动换行，否则横向滚动条会让编辑体验很差
    EditorView.lineWrapping,
    themeCompartment.of([createTheme(), syntaxHighlighting(highlightStyle)]),
    EditorState.changeFilter.of(() => !props.readonly),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      emit('update:modelValue', update.state.doc.toString());
    }),
  ];
}

/** 创建编辑器 */
function mountEditor(): void {
  if (!hostRef.value) return;

  view = new EditorView({
    doc: props.modelValue,
    parent: hostRef.value,
    extensions: createExtensions(),
  });
}

/** 销毁编辑器 */
function destroyEditor(): void {
  view?.destroy();
  view = null;
}

/**
 * 在选区两侧包裹 Markdown 标记（工具栏用），已包裹时反向剥掉。
 *
 * - 有选区：`**选中文本**`，并保持选中（连点可叠加/剥除）
 * - 无选区：插入一对空标记，光标落在中间直接输入
 *
 * @param before 前标记（如 `**`）
 * @param after 后标记（如 `**`；代码块传 `'\n'` 结尾的多行标记）
 */
function toggleWrap(before: string, after: string = before): void {
  if (!view) return;
  const { state } = view;
  const range = state.selection.main;
  const doc = state.doc.toString();

  // 两侧已有一模一样的标记 → 剥掉（toggle 的「取消」半边）
  const hasBefore = doc.slice(Math.max(0, range.from - before.length), range.from) === before;
  const hasAfter = doc.slice(range.to, Math.min(doc.length, range.to + after.length)) === after;
  if (hasBefore && hasAfter) {
    view.dispatch({
      changes: [
        { from: range.from - before.length, to: range.from },
        { from: range.to, to: range.to + after.length },
      ],
      selection: { anchor: range.from - before.length, head: range.to - before.length },
    });
    view.focus();
    return;
  }

  const selected = doc.slice(range.from, range.to);
  view.dispatch({
    changes: { from: range.from, to: range.to, insert: before + selected + after },
    // 有选区保持选中（方便继续输入或再剥）；无选区光标落中间
    selection: {
      anchor: range.from + before.length,
      head: range.from + before.length + selected.length,
    },
  });
  view.focus();
}

/**
 * 切换选区所在行的行首前缀（标题 `## `、引用 `> `、列表 `- ` 等）。
 *
 * 多行选区逐行生效；行首已有该前缀则去掉（toggle）。
 *
 * @param prefix 行首标记（含尾随空格）
 */
function toggleLinePrefix(prefix: string): void {
  if (!view) return;
  const { state } = view;
  const range = state.selection.main;
  const doc = state.doc;

  // 选区覆盖到的行：从起点所在行到终点所在行（终点在行首时不算那一行）
  const firstLine = doc.lineAt(range.from).number;
  const lastLine = doc.lineAt(Math.max(range.from, range.to - (range.empty ? 0 : 1))).number;

  const changes: { from: number; to?: number; insert?: string }[] = [];
  for (let no = firstLine; no <= lastLine; no += 1) {
    const line = doc.line(no);
    if (line.text.startsWith(prefix)) {
      changes.push({ from: line.from, to: line.from + prefix.length, insert: '' });
    } else {
      changes.push({ from: line.from, insert: prefix });
    }
  }

  if (changes.length === 0) return;
  view.dispatch({ changes });
  view.focus();
}

/**
 * 在当前光标 / 选区插入文本，并把光标放到插入内容之后。
 *
 * 通过 `view.dispatch` 变更文档：既进入 CodeMirror 历史栈（可撤销），
 * 也走 updateListener → update:modelValue → store 的防抖保存链路。
 * 不要绕过编辑器直接改 props，否则 watcher 会重建实例、丢掉光标。
 *
 * @param text 要插入的文本（表情、日期等普通 Unicode 文本）
 */
function insertText(text: string): void {
  if (!view || !text) return;
  const { from, to } = view.state.selection.main;
  const result = insertTextAtSelection(view.state.doc.toString(), from, to, text);

  view.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: result.from },
    scrollIntoView: true,
  });
  view.focus();
}

onMounted(mountEditor);
onBeforeUnmount(destroyEditor);

// 外部改正文（切换笔记、加载完成）：重建实例。
// 不逐字符同步：编辑器是受控的，把自己 emit 出去的值再写回来会造成光标跳动。
watch(
  () => props.modelValue,
  (next) => {
    if (!view) return;
    if (view.state.doc.toString() === next) return;
    destroyEditor();
    mountEditor();
  },
);

// 亮暗切换：只重配主题隔舱，保留光标与滚动位置
watch(
  () => theme.isDark,
  () => {
    view?.dispatch({
      effects: themeCompartment.reconfigure([createTheme(), syntaxHighlighting(highlightStyle)]),
    });
  },
);

defineExpose({
  /** 聚焦编辑器 */
  focus: () => view?.focus(),
  /** 选区两侧包裹 Markdown 标记（工具栏） */
  toggleWrap,
  /** 切换选区所在行的行首前缀（工具栏） */
  toggleLinePrefix,
  /** 在光标 / 选区插入文本（表情、日期等） */
  insertText,
});
</script>

<template>
  <div ref="hostRef" class="md-editor" :aria-label="ariaLabel" />
</template>

<style scoped lang="less">
.md-editor {
  height: 100%;
  overflow: auto;

  /* CodeMirror 自身滚动，容器不再产生第二层滚动条 */
  :deep(.cm-editor) {
    height: 100%;
  }

  :deep(.cm-scroller) {
    overflow: auto;

    /* 滚动条隐藏但滚动保留：与阅读视图一致，写作区保持面板干净，
       滚轮 / 触控板 / 键盘照常工作 */
    scrollbar-width: none; /* Firefox */

    &::-webkit-scrollbar {
      display: none; /* Chromium / WebKit */
    }
  }
}
</style>
