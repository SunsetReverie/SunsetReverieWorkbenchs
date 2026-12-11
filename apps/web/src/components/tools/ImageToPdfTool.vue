<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { WbButton, WbIcon, WbTooltip, toast } from '@workbench/ui';
import {
  A4_PAGE_SIZE,
  buildPdfOutputName,
  fitImageIntoPage,
  formatBytes,
  pdfPageSizeForImage,
  sniffKind,
  type SniffedKind,
} from '@workbench/core';
import ToolPanel from './ToolPanel.vue';
// 纯类型导入：编译后擦除，不会把 pdf-lib 拉进主包（运行时仍是动态 import）
import type { PDFDocument, PDFImage } from '@cantoo/pdf-lib';

/**
 * 图片转 PDF：多张图片按顺序合成一个 PDF，每图一页。
 *
 * ## 编码策略：JPEG 直嵌，其余先转 PNG
 *
 * `embedJpg` 能把 JPEG 原样塞进 PDF（无损、快），但只认 JPEG；
 * PNG / WebP / GIF 走「canvas 重编码为 PNG」再 `embedPng`。
 * JPEG 里少数罕见变体（CMYK 等）`embedJpg` 解析不了 ——
 * 捕获后同样落到 canvas 重编码兜底，浏览器能显示的它就能转。
 * 代价是重编码会变大，换来的是「浏览器里能预览的图一定能转」这条简单承诺。
 *
 * ## 为什么 `@cantoo/pdf-lib` 是动态 import
 *
 * 约 100KB gzip，与 PDF 整理工具共用同一个 chunk；
 * 用户第一次选择文件时才下载，首屏不为它付费。
 */

/** 页面模式 */
type PageMode = 'fit' | 'a4';

/** 列表里的一张图 */
interface ImageItem {
  file: File;
  /** 预览用 object URL（卸载时统一 revoke） */
  url: string;
  width: number;
  height: number;
  /** 文件头嗅探结果（决定直嵌还是重编码） */
  kind: SniffedKind;
}

/** 页面模式选项 */
const PAGE_MODES: ReadonlyArray<{ value: PageMode; label: string; hint: string }> = [
  { value: 'fit', label: '跟随图片', hint: '页面尺寸 = 图片尺寸，适合截图与长图' },
  { value: 'a4', label: 'A4 竖版', hint: '固定 A4，图片等比缩放居中，适合打印' },
];

/** A4 模式的四周留白（pt，0.5 英寸） */
const A4_MARGIN_PT = 36;

const items = ref<ImageItem[]>([]);
const pageMode = ref<PageMode>('fit');
const generating = ref(false);

const fileInput = ref<HTMLInputElement | null>(null);

/** 预估输出页数（= 图片张数，模板里直接用） */
const pageCount = computed(() => items.value.length);

/** 组件卸载时释放全部预览 URL，避免内存泄漏 */
onBeforeUnmount(() => {
  items.value.forEach((item) => URL.revokeObjectURL(item.url));
});

/**
 * 追加图片（可多选）。
 *
 * 类型以文件头为准（扩展名可伪造）；尺寸在选择时就读出，
 * 列表里能直接展示「多少 × 多少」，生成时也不再二次解码。
 *
 * @param event 文件选择框的 change 事件
 */
async function addImages(event: Event): Promise<void> {
  const picked = Array.from((event.target as HTMLInputElement).files ?? []);
  (event.target as HTMLInputElement).value = '';

  for (const file of picked) {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const kind = sniffKind(head);

    if (kind !== 'png' && kind !== 'jpeg' && kind !== 'webp' && kind !== 'gif') {
      toast.error(`「${file.name}」不是支持的图片格式（PNG / JPG / WebP / GIF）`);
      continue;
    }

    try {
      const bitmap = await createImageBitmap(file);
      items.value = [
        ...items.value,
        {
          file,
          url: URL.createObjectURL(file),
          width: bitmap.width,
          height: bitmap.height,
          kind,
        },
      ];
      bitmap.close();
    } catch {
      toast.error(`「${file.name}」无法解码，已跳过`);
    }
  }
}

/**
 * 移动列表中的图片（上移 / 下移）。
 *
 * @param index 当前位置
 * @param delta 移动方向（-1 上移，+1 下移）
 */
function moveItem(index: number, delta: -1 | 1): void {
  const target = index + delta;
  const list = items.value;
  if (target < 0 || target >= list.length) return;

  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  items.value = next;
}

/**
 * 移除一张图（同时释放它的预览 URL）。
 *
 * @param index 位置
 */
function removeItem(index: number): void {
  const [removed] = items.value.splice(index, 1);
  if (removed) URL.revokeObjectURL(removed.url);
}

/**
 * 把任意浏览器可解码的图片重编码为 PNG 字节。
 *
 * @param file 源图片
 * @returns PNG 字节
 * @throws Error 当 canvas 不可用或编码失败
 */
async function fileToPngBytes(file: File): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('当前浏览器不支持 canvas 编码');
  }

  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG 编码失败');

  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 把一张图嵌入 PDF 文档。
 *
 * JPEG 直嵌（快且无损），失败或非 JPEG 落到 canvas 重编码 PNG。
 *
 * @param doc 目标文档
 * @param item 图片条目
 * @returns 嵌入后的图片对象（供 `drawImage`）
 * @throws Error 当两种编码路径都失败
 */
async function embedImage(doc: PDFDocument, item: ImageItem): Promise<PDFImage> {
  if (item.kind === 'jpeg') {
    try {
      return await doc.embedJpg(new Uint8Array(await item.file.arrayBuffer()));
    } catch {
      // CMYK 等罕见 JPEG 变体：浏览器能显示，canvas 就能转，落到重编码兜底
    }
  }

  return doc.embedPng(await fileToPngBytes(item.file));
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
 * 合成 PDF 并下载。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function generatePdf(): Promise<void> {
  if (!items.value.length || generating.value) return;

  generating.value = true;
  const loadingId = toast.loading('正在生成 PDF…');

  try {
    const { PDFDocument } = await import('@cantoo/pdf-lib');
    const doc = await PDFDocument.create();

    for (const item of items.value) {
      const image = await embedImage(doc, item);

      if (pageMode.value === 'fit') {
        // 页面 = 图片尺寸（px → pt），图片铺满整页
        const size = pdfPageSizeForImage(item.width, item.height);
        const page = doc.addPage([size.width, size.height]);
        page.drawImage(image, { x: 0, y: 0, width: size.width, height: size.height });
      } else {
        // 固定 A4，图片 contain 适配 + 居中
        const rect = fitImageIntoPage(
          item.width,
          item.height,
          A4_PAGE_SIZE.width,
          A4_PAGE_SIZE.height,
          A4_MARGIN_PT,
        );
        const page = doc.addPage([A4_PAGE_SIZE.width, A4_PAGE_SIZE.height]);
        page.drawImage(image, rect);
      }
    }

    const bytes = await doc.save();
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const name = buildPdfOutputName('images', stamp);
    saveBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    toast.success(`已生成 ${pageCount.value} 页的 PDF`);
  } catch {
    toast.error('生成失败：图片可能已损坏，或浏览器暂不支持该格式');
  } finally {
    toast.dismiss(loadingId);
    generating.value = false;
  }
}
</script>

<template>
  <ToolPanel title="图片转 PDF" desc="多图合成 · 原尺寸 / A4 · 全程本地处理" icon="image">
    <template #actions>
      <WbButton size="sm" :disabled="!items.length || generating" @click="generatePdf">
        生成 PDF（{{ pageCount }} 页）
      </WbButton>
    </template>

    <input
      ref="fileInput"
      type="file"
      accept=".png,.jpg,.jpeg,.webp,.gif,image/png,image/jpeg,image/webp,image/gif"
      multiple
      hidden
      @change="addImages"
    />

    <div class="i2p__modes">
      <WbTooltip v-for="item in PAGE_MODES" :key="item.value" :content="item.hint">
        <button
          class="i2p__mode"
          type="button"
          :class="{ 'is-active': pageMode === item.value }"
          @click="pageMode = item.value"
        >
          {{ item.label }}
        </button>
      </WbTooltip>
    </div>

    <div v-if="items.length" class="i2p__grid">
      <div v-for="(item, index) in items" :key="item.url" class="i2p__card">
        <img class="i2p__thumb" :src="item.url" :alt="item.file.name" />
        <div class="i2p__meta">
          <span class="i2p__order">{{ index + 1 }}</span>
          <WbTooltip class="i2p__name-tip" :content="item.file.name">
            <span class="i2p__name">{{ item.file.name }}</span>
          </WbTooltip>
          <span class="i2p__size">
            {{ item.width }}×{{ item.height }} · {{ formatBytes(item.file.size) }}
          </span>
        </div>
        <div class="i2p__ops">
          <button
            type="button"
            class="i2p__op"
            :disabled="index === 0"
            aria-label="上移"
            @click="moveItem(index, -1)"
          >
            <WbIcon name="chevron-up" :size="14" />
          </button>
          <button
            type="button"
            class="i2p__op"
            :disabled="index === items.length - 1"
            aria-label="下移"
            @click="moveItem(index, 1)"
          >
            <WbIcon name="chevron-down" :size="14" />
          </button>
          <button type="button" class="i2p__op" aria-label="移除" @click="removeItem(index)">
            <WbIcon name="close" :size="14" />
          </button>
        </div>
      </div>
    </div>

    <div v-else class="i2p__drop" @click="fileInput?.click()">
      <WbIcon name="upload" :size="18" />
      <span>点击选择图片（PNG / JPG / WebP / GIF，可多选）</span>
    </div>

    <WbButton v-if="items.length" size="sm" variant="ghost" @click="fileInput?.click()">
      继续添加
    </WbButton>
    <p v-if="items.length" class="i2p__hint">按列表从上到下的顺序合成，每张图一页。</p>
  </ToolPanel>
</template>

<style scoped lang="less">
.i2p__modes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

/* 模式胶囊：与工具箱页头的 pill 同款视觉 */
.i2p__mode {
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

/* 缩略图网格：宽屏 2 列，窄屏 1 列 */
.i2p__grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  margin: @space-3 0;
}

.i2p__card {
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 8px 10px;
  border-radius: @radius-sm;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

/* 缩略图固定视觉尺寸，object-fit 防止长图把卡片撑爆 */
.i2p__thumb {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: @radius-sm;
  object-fit: cover;
  background: #fff;
  box-shadow: var(--wb-shadow-sm);
}

.i2p__meta {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.i2p__order {
  display: none;
}

/* 纵向 flex 下触发 span 会被拉伸到整行宽，内层仍需可被压缩才能省略号截断 */
.i2p__name-tip {
  min-width: 0;

  .i2p__name {
    min-width: 0;
  }
}

.i2p__name {
  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.i2p__size {
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.i2p__ops {
  display: flex;
  flex: none;
  gap: 2px;
}

/* 行内小图标按钮 */
.i2p__op {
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

.i2p__drop {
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

.i2p__hint {
  margin-top: @space-2;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}
</style>
