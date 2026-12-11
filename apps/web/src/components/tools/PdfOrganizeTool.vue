<script setup lang="ts">
import { computed, ref } from 'vue';
import { WbButton, WbIcon, WbTooltip, toast } from '@workbench/ui';
import {
  buildPdfOutputName,
  complementPages,
  formatBytes,
  parsePageRanges,
  sniffKind,
} from '@workbench/core';
import ToolPanel from './ToolPanel.vue';

/**
 * PDF 整理：合并多个 PDF / 提取或删除指定页。
 *
 * ## 为什么 `@cantoo/pdf-lib` 是动态 import
 *
 * 它约 100KB gzip，而工具箱里十几个工具共享一个首屏 ——
 * 静态引入等于让每个访客都为「也许永远不点的 PDF」付流量。
 * `await import(...)` 让 Vite 把它切成独立 chunk，
 * 在用户第一次真正用到（选中文件 / 点生成）时才下载。
 *
 * ## 「删页」为什么没有独立实现
 *
 * 删页 = 提取「其余页」，复用同一条 `copyPages` 链路；
 * 补集计算在 core（`complementPages`）里被单测穷举，组件只做一个开关。
 *
 * ## 加密 PDF
 *
 * `ignoreEncryption: true` 允许加载带所有者密码的文件（只读不改权限），
 * 但内容流仍是密文，提取出来是空白 —— 这类文件在选择时就报错拦下，
 * 而不是让用户拿到一个坏产物。
 */

/** 工作模式 */
type Mode = 'merge' | 'extract';

/** 提取动作：keep = 只留所选页，drop = 去掉所选页 */
type ExtractAction = 'keep' | 'drop';

/** 模式选项 */
const MODES: ReadonlyArray<{ value: Mode; label: string }> = [
  { value: 'merge', label: '合并' },
  { value: 'extract', label: '提取 / 删页' },
];

/** 提取动作选项 */
const ACTIONS: ReadonlyArray<{ value: ExtractAction; label: string; hint: string }> = [
  { value: 'keep', label: '提取所选', hint: '输出只包含所选页' },
  { value: 'drop', label: '删除所选', hint: '输出包含所选页之外的页' },
];

const mode = ref<Mode>('merge');

/* ==================== 合并模式 ==================== */

/** 待合并的文件（按列表顺序拼接） */
const mergeFiles = ref<File[]>([]);
const merging = ref(false);

/* ==================== 提取模式 ==================== */

const extractFile = ref<File | null>(null);
/** 源文档总页数（选择文件时读出，供范围校验与界面提示） */
const extractTotalPages = ref(0);
const pagesInput = ref('');
const extractAction = ref<ExtractAction>('keep');
const extracting = ref(false);

/** 隐藏的文件选择框（合并 / 提取各一个，accept 不同语义但同为 PDF） */
const mergeInput = ref<HTMLInputElement | null>(null);
const extractInput = ref<HTMLInputElement | null>(null);

/** 页范围输入的解析结果（实时反馈，生成前就能看到错误） */
const pagesResult = computed(() => parsePageRanges(pagesInput.value, extractTotalPages.value));

/** 提取模式最终会输出的页数（keep = 所选页数；drop = 总页数 - 所选页数） */
const outputPageCount = computed(() => {
  if (!pagesResult.value.ok) return 0;
  return extractAction.value === 'keep'
    ? pagesResult.value.pages.length
    : extractTotalPages.value - pagesResult.value.pages.length;
});

/**
 * 读取文件头并确认内容确实是 PDF。
 *
 * 扩展名可以伪造，类型一律以文件头（`%PDF`）为准 ——
 * 与上传链路（`validateUpload`）同一原则。
 *
 * @param file 待检查的文件
 * @returns 是否是 PDF
 */
async function isPdfFile(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return sniffKind(head) === 'pdf';
}

/**
 * 追加合并文件（可多选）。
 *
 * 非法文件逐个跳过并提示，不因为一个坏文件丢弃整批选择。
 *
 * @param event 文件选择框的 change 事件
 */
async function addMergeFiles(event: Event): Promise<void> {
  const picked = Array.from((event.target as HTMLInputElement).files ?? []);
  (event.target as HTMLInputElement).value = '';

  for (const file of picked) {
    if (!(await isPdfFile(file))) {
      toast.error(`「${file.name}」不是有效的 PDF 文件`);
      continue;
    }
    mergeFiles.value = [...mergeFiles.value, file];
  }
}

/**
 * 移动列表中的文件（上移 / 下移）。
 *
 * @param index 当前位置
 * @param delta 移动方向（-1 上移，+1 下移）
 */
function moveFile(index: number, delta: -1 | 1): void {
  const target = index + delta;
  const list = mergeFiles.value;
  if (target < 0 || target >= list.length) return;

  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  mergeFiles.value = next;
}

/**
 * 移除一个合并文件。
 *
 * @param index 位置
 */
function removeFile(index: number): void {
  mergeFiles.value = mergeFiles.value.filter((_, current) => current !== index);
}

/**
 * 用 Blob 触发浏览器下载。
 *
 * @param blob 文件内容
 * @param name 下载文件名
 */
function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = name;
  link.click();

  // 立即撤销会让部分浏览器来不及读，延后一拍
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 把 pdf-lib 的加载错误翻译成用户能懂的话。
 *
 * @param error 任意抛出的值
 * @returns 可读的原因
 */
function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/encrypt/i.test(message)) return '文件已加密，无法处理';
  return '文件可能已损坏或不是标准 PDF';
}

/**
 * 合并全部文件并下载。
 *
 * `copyPages` 是跨文档复制页对象（含字体、图片等资源引用），
 * 直接 `addPage` 别的文档的页对象会产出坏文件 —— 这是 pdf-lib 的标准做法。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function mergePdfs(): Promise<void> {
  const files = mergeFiles.value;
  if (!files.length || merging.value) return;

  merging.value = true;
  const loadingId = toast.loading('正在合并…');

  try {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const out = await PDFDocument.create();

    for (const file of files) {
      const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
      const copied = await out.copyPages(src, src.getPageIndices());
      copied.forEach((page) => out.addPage(page));
    }

    const bytes = await out.save();
    const name = buildPdfOutputName(files[0]!.name, 'merged');
    saveBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    toast.success(`已合并 ${files.length} 个文件，共 ${out.getPageCount()} 页`);
  } catch (error) {
    toast.error(`合并失败：${describeError(error)}`);
  } finally {
    toast.dismiss(loadingId);
    merging.value = false;
  }
}

/**
 * 选择要提取 / 删页的源文件，并立即读出总页数。
 *
 * 页数在选择时就拿到：范围校验（`parsePageRanges`）依赖它，
 * 界面也能提示「共 N 页」，用户不用猜 5-8 有没有越界。
 *
 * @param event 文件选择框的 change 事件
 */
async function pickExtractFile(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  (event.target as HTMLInputElement).value = '';
  if (!file) return;

  if (!(await isPdfFile(file))) {
    toast.error(`「${file.name}」不是有效的 PDF 文件`);
    return;
  }

  try {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    extractTotalPages.value = doc.getPageCount();
    extractFile.value = file;
    pagesInput.value = '';
  } catch (error) {
    extractFile.value = null;
    extractTotalPages.value = 0;
    toast.error(`无法读取「${file.name}」：${describeError(error)}`);
  }
}

/**
 * 提取或删除所选页并下载。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function runExtract(): Promise<void> {
  const file = extractFile.value;
  if (!file || extracting.value) return;

  const parsed = parsePageRanges(pagesInput.value, extractTotalPages.value);
  if (!parsed.ok) {
    toast.error(parsed.error);
    return;
  }

  // 页码是 1-based，pdf-lib 的页下标是 0-based
  const keep =
    extractAction.value === 'keep'
      ? parsed.pages
      : complementPages(parsed.pages, extractTotalPages.value);

  extracting.value = true;
  const loadingId = toast.loading('正在生成…');

  try {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const src = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const copied = await out.copyPages(
      src,
      keep.map((page) => page - 1),
    );
    copied.forEach((page) => out.addPage(page));

    const bytes = await out.save();
    const suffix = extractAction.value === 'keep' ? `pages-${parsed.pages.join('-')}` : 'trimmed';
    const name = buildPdfOutputName(file.name, suffix);
    saveBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    toast.success(`已生成 ${out.getPageCount()} 页的 PDF`);
  } catch (error) {
    toast.error(`生成失败：${describeError(error)}`);
  } finally {
    toast.dismiss(loadingId);
    extracting.value = false;
  }
}
</script>

<template>
  <ToolPanel title="PDF 整理" desc="合并多个 PDF · 提取或删除指定页 · 全程本地处理" icon="note">
    <template #actions>
      <WbButton
        v-if="mode === 'merge'"
        size="sm"
        :disabled="!mergeFiles.length || merging"
        @click="mergePdfs"
      >
        合并并下载
      </WbButton>
      <WbButton
        v-else
        size="sm"
        :disabled="!extractFile || !pagesResult.ok || !outputPageCount || extracting"
        @click="runExtract"
      >
        生成并下载
      </WbButton>
    </template>

    <!-- 模式切换 -->
    <div class="pdforg__modes">
      <button
        v-for="item in MODES"
        :key="item.value"
        class="pdforg__mode"
        type="button"
        :class="{ 'is-active': mode === item.value }"
        @click="mode = item.value"
      >
        {{ item.label }}
      </button>
    </div>

    <!-- 合并模式 -->
    <template v-if="mode === 'merge'">
      <input
        ref="mergeInput"
        type="file"
        accept=".pdf,application/pdf"
        multiple
        hidden
        @change="addMergeFiles"
      />

      <div class="pdforg__list">
        <div
          v-for="(file, index) in mergeFiles"
          :key="`${file.name}-${index}`"
          class="pdforg__item"
        >
          <span class="pdforg__order">{{ index + 1 }}</span>
          <WbTooltip class="pdforg__name-tip" :content="file.name">
            <span class="pdforg__name">{{ file.name }}</span>
          </WbTooltip>
          <span class="pdforg__size">{{ formatBytes(file.size) }}</span>
          <span class="pdforg__ops">
            <button
              type="button"
              class="pdforg__op"
              :disabled="index === 0"
              aria-label="上移"
              @click="moveFile(index, -1)"
            >
              <WbIcon name="chevron-up" :size="14" />
            </button>
            <button
              type="button"
              class="pdforg__op"
              :disabled="index === mergeFiles.length - 1"
              aria-label="下移"
              @click="moveFile(index, 1)"
            >
              <WbIcon name="chevron-down" :size="14" />
            </button>
            <button type="button" class="pdforg__op" aria-label="移除" @click="removeFile(index)">
              <WbIcon name="close" :size="14" />
            </button>
          </span>
        </div>
      </div>

      <WbButton size="sm" variant="ghost" @click="mergeInput?.click()">添加 PDF 文件</WbButton>
      <p class="pdforg__hint">按列表从上到下的顺序拼接成一个 PDF。</p>
    </template>

    <!-- 提取 / 删页模式 -->
    <template v-else>
      <input
        ref="extractInput"
        type="file"
        accept=".pdf,application/pdf"
        hidden
        @change="pickExtractFile"
      />

      <div v-if="!extractFile" class="pdforg__drop" @click="extractInput?.click()">
        <WbIcon name="upload" :size="18" />
        <span>点击选择一个 PDF 文件</span>
      </div>

      <template v-else>
        <div class="pdforg__source">
          <WbTooltip class="pdforg__name-tip" :content="extractFile.name">
            <span class="pdforg__name">{{ extractFile.name }}</span>
          </WbTooltip>
          <span class="pdforg__size">共 {{ extractTotalPages }} 页</span>
          <button
            type="button"
            class="pdforg__op"
            aria-label="换一个文件"
            @click="extractInput?.click()"
          >
            <WbIcon name="refresh" :size="14" />
          </button>
        </div>

        <input
          v-model="pagesInput"
          class="pdforg__input"
          type="text"
          spellcheck="false"
          :placeholder="`页码范围，如 1-3, 5（共 ${extractTotalPages} 页）`"
          aria-label="页码范围"
        />

        <div class="pdforg__actions-row">
          <WbTooltip v-for="item in ACTIONS" :key="item.value" :content="item.hint">
            <button
              class="pdforg__mode"
              type="button"
              :class="{ 'is-active': extractAction === item.value }"
              @click="extractAction = item.value"
            >
              {{ item.label }}
            </button>
          </WbTooltip>
        </div>

        <p v-if="pagesInput.trim() && !pagesResult.ok" class="pdforg__error">
          {{ pagesResult.error }}
        </p>
        <p v-else-if="pagesResult.ok" class="pdforg__hint">
          将输出 {{ outputPageCount }} 页
          <template v-if="!outputPageCount">（结果为空，无法生成）</template>
        </p>
      </template>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.pdforg__modes,
.pdforg__actions-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.pdforg__actions-row {
  margin-top: @space-3;
}

/* 模式胶囊：与工具箱页头的 pill 同款视觉 */
.pdforg__mode {
  padding: 5px 14px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 12px;
  font-weight: 500;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  transition: all 0.2s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }

  &.is-active {
    font-weight: 600;
    color: var(--wb-color-on-primary);
    border-color: transparent;
    background: var(--wb-gradient);
  }
}

.pdforg__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: @space-3 0;
}

.pdforg__item,
.pdforg__source {
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 8px 12px;
  border-radius: @radius-sm;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

.pdforg__order {
  flex: none;
  min-width: 18px;

  font-size: 11px;
  font-weight: 700;
  text-align: center;
  color: var(--wb-color-on-primary);

  background: var(--wb-gradient);
  border-radius: @radius-pill;
}

/* WbTooltip 的触发 span 取代原 span 成为 flex 项，需接住 flex: 1 */
.pdforg__name-tip {
  flex: 1;
  min-width: 0;
}

.pdforg__name {
  flex: 1;
  min-width: 0;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.pdforg__size {
  flex: none;

  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.pdforg__ops {
  display: flex;
  flex: none;
  gap: 2px;
}

/* 行内小图标按钮 */
.pdforg__op {
  display: grid;
  place-items: center;

  width: 24px;
  height: 24px;
  border-radius: @radius-sm;

  color: var(--wb-color-text-3);
  cursor: pointer;

  transition: all 0.15s;

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }

  &:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
}

.pdforg__hint {
  margin-top: @space-2;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.pdforg__drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;

  margin: @space-2 0;
  padding: 26px 16px;
  border-radius: @radius-md;
  border: 1px dashed var(--wb-glass-border-soft);

  font-size: 12.5px;
  color: var(--wb-color-text-3);
  cursor: pointer;

  transition: all 0.2s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-2);
    border-color: color-mix(in srgb, var(--wb-color-primary) 45%, transparent);
  }
}

.pdforg__input {
  .glassy-field(@radius-sm);

  width: 100%;
  margin-top: @space-3;
  padding: 9px 13px;
  font-family: inherit;
  font-variant-numeric: tabular-nums;

  .focus-ring();
}

.pdforg__error {
  margin-top: @space-2;
  font-size: 12px;
  color: var(--wb-color-danger);
}
</style>
