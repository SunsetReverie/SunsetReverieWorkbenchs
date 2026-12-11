<script setup lang="ts">
import { computed, ref } from 'vue';
import { WbButton, WbIcon, WbTooltip, toast } from '@workbench/ui';
import {
  buildPageImageName,
  parsePageRanges,
  pdfNameStem,
  scaleForDpi,
  sniffKind,
  type PageRangesResult,
} from '@workbench/core';
import ToolPanel from './ToolPanel.vue';
// 纯类型导入：编译后擦除，不会把 pdf.js 拉进主包（运行时仍是动态 import）
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';

/**
 * PDF 转图片：逐页渲染为 PNG / JPG 导出。
 *
 * ## 渲染为什么用 pdf.js（`pdfjs-dist`）
 *
 * pdf-lib 只能**写** PDF，渲染（PDF → 位图）必须走 Mozilla 的 pdf.js。
 * 它约 300KB minified，与 worker 一起被 Vite 切成独立 chunk，
 * 用户第一次选择文件时才下载 —— 首屏与工具箱页面都不为它付费。
 *
 * ## 多页输出为什么打 zip
 *
 * 逐页触发十几次浏览器下载会触发「下载多个文件」权限询问，
 * 且下载目录瞬间被同名文件淹没；单页时仍直接下载图片（不值得开 zip）。
 *
 * ## 内存与数据所有权
 *
 * `getDocument({ data })` 会把 buffer **transfer** 给 worker（原 buffer 被 detach），
 * 因此渲染前每次都从 File 重新读字节，绝不复用旧 buffer；
 * 逐页 await 渲染（不并发），300 DPI 的 A4 页面一张 canvas 就要 30MB+，
 * 并发渲染大文档会把标签页内存打爆。
 */

/** 输出格式 */
type ImageFormat = 'png' | 'jpeg';

/** 格式选项 */
const FORMATS: ReadonlyArray<{ value: ImageFormat; label: string; hint: string }> = [
  { value: 'png', label: 'PNG', hint: '无损，文字边缘锐利，文件较大' },
  { value: 'jpeg', label: 'JPG', hint: '有损压缩，文件小，适合照片型页面' },
];

/** 清晰度选项（DPI） */
const DPI_OPTIONS: ReadonlyArray<{ value: number; label: string; hint: string }> = [
  { value: 72, label: '72 · 屏幕', hint: '与 PDF 原始尺寸 1:1' },
  { value: 150, label: '150 · 常规', hint: '约 2 倍尺寸，日常阅读与分享够用' },
  { value: 300, label: '300 · 打印', hint: '约 4 倍尺寸，印刷级清晰度，文件最大' },
];

/** JPG 编码质量（0~1）：0.92 是「看不出损失」与体积的公认平衡点 */
const JPEG_QUALITY = 0.92;

const pdfFile = ref<File | null>(null);
/** 源文档总页数（选择文件时读出） */
const totalPages = ref(0);
/** 第一页在 1:1 下的尺寸（pt），用于预估输出像素 */
const baseWidth = ref(0);
const baseHeight = ref(0);

const pagesInput = ref('');
const format = ref<ImageFormat>('png');
const dpi = ref(150);
const generating = ref(false);

const fileInput = ref<HTMLInputElement | null>(null);

/** 页范围解析：留空 = 全部页（parsePageRanges 对空输入报错，这里在组件层兜底） */
const pagesResult = computed<PageRangesResult>(() => {
  if (!totalPages.value) return { ok: false, error: '尚未选择文件' };

  const input = pagesInput.value.trim();
  if (!input) {
    return {
      ok: true,
      pages: Array.from({ length: totalPages.value }, (_, index) => index + 1),
    };
  }

  return parsePageRanges(input, totalPages.value);
});

/** 按当前 DPI 预估每页输出尺寸（px） */
const previewSize = computed(() => {
  if (!baseWidth.value) return '';

  const scale = scaleForDpi(dpi.value);
  return `${Math.round(baseWidth.value * scale)} × ${Math.round(baseHeight.value * scale)} px`;
});

/** 导出摘要文案：页数 + 预估尺寸（尺寸未知时只报页数） */
const exportSummary = computed(() => {
  const count = pagesResult.value.ok ? pagesResult.value.pages.length : 0;
  return previewSize.value
    ? `将导出 ${count} 张图片 · 每页约 ${previewSize.value}`
    : `将导出 ${count} 张图片`;
});

/** 当前格式对应的扩展名 */
const ext = computed(() => (format.value === 'png' ? 'png' : 'jpg'));

/**
 * 动态加载 pdf.js 并配置 worker。
 *
 * worker 以 `?url` 引入：Vite 把它作为静态资源切出去，
 * 运行时 pdf.js 自己 `new Worker(url, { type: 'module' })`。
 * `workerSrc` 设置是幂等的，多次调用无害。
 *
 * @returns pdf.js 模块命名空间
 */
async function loadPdfjs() {
  const [pdfjs, { default: workerUrl }] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);

  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

/**
 * 选择源 PDF 并读出总页数与首页尺寸。
 *
 * 页数供范围校验，首页尺寸供输出像素预估 —— 都在选择时一次拿全，
 * 导出时不再为元信息二次解析文档。
 *
 * @param event 文件选择框的 change 事件
 */
async function pickPdf(event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  (event.target as HTMLInputElement).value = '';
  if (!file) return;

  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (sniffKind(head) !== 'pdf') {
    toast.error(`「${file.name}」不是有效的 PDF 文件`);
    return;
  }

  let loadingTask: PDFDocumentLoadingTask | null = null;

  try {
    const pdfjs = await loadPdfjs();
    loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await loadingTask.promise;

    totalPages.value = doc.numPages;
    const first = await doc.getPage(1);
    const viewport = first.getViewport({ scale: 1 });
    baseWidth.value = viewport.width;
    baseHeight.value = viewport.height;

    pdfFile.value = file;
    pagesInput.value = '';
  } catch {
    pdfFile.value = null;
    totalPages.value = 0;
    toast.error(`无法读取「${file.name}」（可能已加密或损坏）`);
  } finally {
    // 6.x 的 destroy 在 loadingTask 上（终止 worker 并释放文档资源）
    await loadingTask?.destroy();
  }
}

/**
 * 把一页渲染为图片 Blob。
 *
 * pdf.js 6.x 直接传 `canvas`（内部自取 2D context），
 * 且默认以白底渲染（`background: 'rgb(255,255,255)'`）——
 * JPG 没有 alpha 通道，若渲染在透明背景上会变黑，白底默认恰好规避了它。
 *
 * @param doc 已打开的 PDF 文档
 * @param pageNumber 页码（1-based）
 * @param scale 渲染倍率（来自 `scaleForDpi`）
 * @returns 图片 Blob
 * @throws Error 当 canvas 不可用或渲染失败
 */
async function renderPageToBlob(
  doc: PDFDocumentProxy,
  pageNumber: number,
  scale: number,
): Promise<Blob> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  await page.render({ canvas, viewport }).promise;

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(
      resolve,
      `image/${format.value}`,
      format.value === 'jpeg' ? JPEG_QUALITY : undefined,
    ),
  );
  if (!blob) throw new Error(`第 ${pageNumber} 页编码失败`);

  return blob;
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
 * 按当前设置导出图片（单页直接下载，多页打包 zip）。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function exportImages(): Promise<void> {
  const file = pdfFile.value;
  const parsed = pagesResult.value;
  if (!file || !parsed.ok || generating.value) return;

  generating.value = true;
  const loadingId = toast.loading(`正在渲染 ${parsed.pages.length} 页…`);

  let loadingTask: PDFDocumentLoadingTask | null = null;

  try {
    const pdfjs = await loadPdfjs();
    // data 会被 transfer 给 worker（原 buffer detach），每次导出都重新读字节
    loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await loadingTask.promise;
    const scale = scaleForDpi(dpi.value);

    const entries: Array<{ name: string; blob: Blob }> = [];
    for (const pageNumber of parsed.pages) {
      const blob = await renderPageToBlob(doc, pageNumber, scale);
      entries.push({ name: buildPageImageName(file.name, pageNumber, ext.value), blob });
    }

    if (entries.length === 1) {
      saveBlob(entries[0]!.blob, entries[0]!.name);
    } else {
      const { default: JSZip } = await import('jszip');
      const zip = new JSZip();
      entries.forEach((entry) => zip.file(entry.name, entry.blob));

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      saveBlob(zipBlob, `${pdfNameStem(file.name)}-pages.zip`);
    }

    toast.success(`已导出 ${entries.length} 张图片（${dpi.value} DPI）`);
  } catch {
    toast.error('导出失败：文档可能已加密、损坏，或页面过于复杂');
  } finally {
    // 终止 worker 并释放文档资源（6.x 的 destroy 在 loadingTask 上）
    await loadingTask?.destroy();
    toast.dismiss(loadingId);
    generating.value = false;
  }
}
</script>

<template>
  <ToolPanel
    title="PDF 转图片"
    desc="逐页导出 PNG / JPG · 可选页码与清晰度 · 全程本地处理"
    icon="image"
  >
    <template #actions>
      <WbButton
        size="sm"
        :disabled="!pdfFile || !pagesResult.ok || generating"
        @click="exportImages"
      >
        导出图片
      </WbButton>
    </template>

    <input ref="fileInput" type="file" accept=".pdf,application/pdf" hidden @change="pickPdf" />

    <div v-if="!pdfFile" class="p2i__drop" @click="fileInput?.click()">
      <WbIcon name="upload" :size="18" />
      <span>点击选择一个 PDF 文件</span>
    </div>

    <template v-else>
      <div class="p2i__source">
        <WbTooltip class="p2i__name-tip" :content="pdfFile.name">
          <span class="p2i__name">{{ pdfFile.name }}</span>
        </WbTooltip>
        <span class="p2i__size">共 {{ totalPages }} 页</span>
        <button type="button" class="p2i__op" aria-label="换一个文件" @click="fileInput?.click()">
          <WbIcon name="refresh" :size="14" />
        </button>
      </div>

      <input
        v-model="pagesInput"
        class="p2i__input"
        type="text"
        spellcheck="false"
        :placeholder="`页码范围，留空导出全部（如 1-3, 5，共 ${totalPages} 页）`"
        aria-label="页码范围"
      />

      <div class="p2i__row">
        <WbTooltip v-for="item in FORMATS" :key="item.value" :content="item.hint">
          <button
            class="p2i__chip"
            type="button"
            :class="{ 'is-active': format === item.value }"
            @click="format = item.value"
          >
            {{ item.label }}
          </button>
        </WbTooltip>

        <span class="p2i__divider" />

        <WbTooltip v-for="item in DPI_OPTIONS" :key="item.value" :content="item.hint">
          <button
            class="p2i__chip"
            type="button"
            :class="{ 'is-active': dpi === item.value }"
            @click="dpi = item.value"
          >
            {{ item.label }}
          </button>
        </WbTooltip>
      </div>

      <p v-if="pagesInput.trim() && !pagesResult.ok" class="p2i__error">
        {{ pagesResult.error }}
      </p>
      <p v-else class="p2i__hint">{{ exportSummary }}</p>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.p2i__drop {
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

.p2i__source {
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 8px 12px;
  border-radius: @radius-sm;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

/* WbTooltip 的触发 span 取代原 span 成为 flex 项，需接住 flex: 1 */
.p2i__name-tip {
  flex: 1;
  min-width: 0;
}

.p2i__name {
  flex: 1;
  min-width: 0;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.p2i__size {
  flex: none;

  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

/* 行内小图标按钮 */
.p2i__op {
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
}

.p2i__input {
  .glassy-field(@radius-sm);

  width: 100%;
  margin-top: @space-3;
  padding: 9px 13px;
  font-family: inherit;
  font-variant-numeric: tabular-nums;

  .focus-ring();
}

.p2i__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: @space-3;
}

/* 选项胶囊：与工具箱页头的 pill 同款视觉 */
.p2i__chip {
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

/* 格式组与 DPI 组之间的分隔线 */
.p2i__divider {
  align-self: stretch;
  width: 1px;
  margin: 2px 4px;
  background: var(--wb-glass-border-soft);
}

.p2i__hint {
  margin-top: @space-2;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.p2i__error {
  margin-top: @space-2;
  font-size: 12px;
  color: var(--wb-color-danger);
}
</style>
