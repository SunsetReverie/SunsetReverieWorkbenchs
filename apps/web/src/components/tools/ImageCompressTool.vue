<script setup lang="ts">
import { computed, ref } from 'vue';
import { WbButton, WbIcon, WbTooltip, toast } from '@workbench/ui';
import {
  autoOutputMime,
  buildCompressedImageName,
  fitIntoLimit,
  formatBytes,
  imageSize,
  savedPercent,
  sniffKind,
  type BitmapKind,
  type EncodableMime,
} from '@workbench/core';
import ToolPanel from './ToolPanel.vue';

/**
 * 图片压缩：canvas 解码 → 按设置重编码，全程本地不上传。
 *
 * - 不用第三方压缩库：`canvas.toBlob(mime, quality)` 就是各格式编码器的
 *   官方入口，日常「发出去之前压一压」场景原生足够，不值得拖 wasm。
 * - 选择文件时只读 256KB 文件头（`sniffKind` 验真 + `imageSize` 解析尺寸），
 *   不解码像素；真正的解码推迟到点「开始压缩」，逐张串行并即时 `close()`。
 * - 压缩后反而更大（小图转 JPEG 常见）时保留原文件并如实标注 ——
 *   承诺是「不变大」，不是「一定变小」。
 */

/** 单个文件的选择态 */
interface PickedImage {
  file: File;
  /** 嗅探出的位图类型 */
  kind: BitmapKind;
  /** 原始尺寸（文件头解析；0 = 未能解析，压缩时以解码结果为准） */
  width: number;
  height: number;
}

/** 单个文件的压缩结果 */
interface CompressResult {
  file: File;
  /** 输出文件名（失败 / 原样保留时为原文件名） */
  name: string;
  sourceSize: number;
  /** 输出尺寸（px） */
  outWidth: number;
  outHeight: number;
  /** 输出 MIME（null = 该文件压缩失败） */
  outMime: EncodableMime | null;
  /** 压缩后更大 → 保留原文件（blob 即原 File） */
  kept: boolean;
  blob: Blob;
  /** 节省百分比（一位小数；失败 / 保留时为 0） */
  saved: number;
  /** 失败原因，空字符串 = 成功 */
  error: string;
}

/** 输出格式选项 */
const FORMAT_OPTIONS: ReadonlyArray<{ value: string; label: string; hint: string }> = [
  { value: 'auto', label: '跟随原格式', hint: 'PNG→PNG · JPG→JPG · WebP→WebP · GIF→JPG' },
  { value: 'image/jpeg', label: 'JPG', hint: '兼容性最好，照片压缩率高' },
  { value: 'image/webp', label: 'WebP', hint: '通常比 JPG 再小 25-35%' },
  { value: 'image/png', label: 'PNG', hint: '无损，仅缩小尺寸可减小体积' },
];

/** MIME → 扩展名（输出命名用） */
const MIME_EXT: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** sniffKind 图片分支中可被 canvas 解码的类型集合 */
const BITMAP_KINDS: ReadonlySet<string> = new Set(['png', 'jpeg', 'gif', 'webp']);

/**
 * 判断嗅探结果是否为可压缩的位图类型。
 *
 * @param kind sniffKind 的返回值
 * @returns 是否为 png / jpeg / gif / webp 之一
 */
function isBitmapKind(kind: string): kind is BitmapKind {
  return BITMAP_KINDS.has(kind);
}

const picked = ref<PickedImage[]>([]);
const results = ref<CompressResult[]>([]);
const format = ref('auto');
/** 编码质量（1-100 滑块值；传给 toBlob 前除以 100） */
const quality = ref(85);
const maxSideInput = ref('');
const compressing = ref(false);

const fileInput = ref<HTMLInputElement | null>(null);

/**
 * 解析最大边长输入：留空 = 不限制；非空但非正整数时返回 null（非法）。
 */
const maxSide = computed<number | null>(() => {
  const input = maxSideInput.value.trim();
  if (!input) return null;

  const value = Number(input);
  return Number.isInteger(value) && value > 0 ? value : null;
});

/** 最大边长输入是否非法（非空且解析失败） */
const maxSideInvalid = computed(() => Boolean(maxSideInput.value.trim()) && maxSide.value === null);

/**
 * 当前设置下质量参数是否无效（PNG 编码忽略 quality）。
 *
 * 显式选 PNG，或「跟随原格式」且所有源都是 PNG 时禁用滑块，
 * 以免用户误以为调它有用。
 */
const qualityDisabled = computed(() => {
  if (format.value === 'image/png') return true;
  return (
    format.value === 'auto' &&
    picked.value.length > 0 &&
    picked.value.every((item) => item.kind === 'png')
  );
});

/** 汇总统计：成功项的压缩前后总量与节省 */
const summary = computed(() => {
  const ok = results.value.filter((item) => !item.error);
  const before = ok.reduce((sum, item) => sum + item.sourceSize, 0);
  const after = ok.reduce((sum, item) => sum + item.blob.size, 0);

  return { count: ok.length, before, after, saved: before > 0 ? savedPercent(before, after) : 0 };
});

/**
 * 决定某个源文件的输出 MIME。
 *
 * @param kind 源文件嗅探类型
 * @returns canvas 可编码的输出 MIME
 */
function outputMimeFor(kind: BitmapKind): EncodableMime {
  return format.value === 'auto' ? autoOutputMime(kind) : (format.value as EncodableMime);
}

/**
 * 选择图片：只读文件头验真与解析尺寸，不解码像素。
 *
 * 不支持的文件逐个 toast 说明后跳过，不中断整批；
 * 新选择会使上一次的压缩结果失效。
 *
 * @param event 文件选择框的 change 事件
 */
async function pickImages(event: Event): Promise<void> {
  const files = Array.from((event.target as HTMLInputElement).files ?? []);
  (event.target as HTMLInputElement).value = '';
  if (!files.length) return;

  const accepted: PickedImage[] = [];
  for (const file of files) {
    const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
    const kind = sniffKind(head);

    if (!isBitmapKind(kind)) {
      toast.error(
        kind === 'svg'
          ? `「${file.name}」是矢量图，无需压缩`
          : `「${file.name}」不是支持的格式（PNG / JPG / WebP / GIF）`,
      );
      continue;
    }

    const size = imageSize(head);
    accepted.push({ file, kind, width: size?.width ?? 0, height: size?.height ?? 0 });
  }

  if (accepted.length) {
    picked.value = [...picked.value, ...accepted];
    results.value = [];
  }
}

/**
 * 移除一个待压缩文件，并使其结果失效。
 *
 * @param index 在待压缩列表中的下标
 */
function removeAt(index: number): void {
  picked.value = picked.value.filter((_, i) => i !== index);
  results.value = [];
}

/**
 * 压缩单个文件：解码 → 等比缩放 → 重编码 → 与原文件比较。
 *
 * `imageOrientation: 'from-image'` 让浏览器应用 EXIF 方向，压出来的图不会
 * 「躺倒」；GIF 自动取首帧。编码结果与请求 MIME 不符（老 Safari 不支持
 * WebP 编码时静默回退 PNG）视为失败。
 *
 * @param item 待压缩文件
 * @returns 压缩结果（失败时也返回条目，error 字段说明原因）
 */
async function compressOne(item: PickedImage): Promise<CompressResult> {
  const base: CompressResult = {
    file: item.file,
    name: item.file.name,
    sourceSize: item.file.size,
    outWidth: 0,
    outHeight: 0,
    outMime: null,
    kept: true,
    blob: item.file,
    saved: 0,
    error: '',
  };

  try {
    const mime = outputMimeFor(item.kind);
    const limit = maxSide.value;

    // from-image：应用 EXIF 方向，避免带旋转信息的照片压完「躺倒」
    const bitmap = await createImageBitmap(item.file, { imageOrientation: 'from-image' });
    let outWidth = bitmap.width;
    let outHeight = bitmap.height;

    try {
      if (limit) {
        const fitted = fitIntoLimit(bitmap.width, bitmap.height, limit);
        outWidth = fitted.width;
        outHeight = fitted.height;
      }

      const canvas = document.createElement('canvas');
      canvas.width = outWidth;
      canvas.height = outHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('当前浏览器不支持 canvas 渲染');
      ctx.drawImage(bitmap, 0, 0, outWidth, outHeight);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, mime, mime === 'image/png' ? undefined : quality.value / 100),
      );
      if (!blob) throw new Error('编码失败');
      // toBlob 对不支持的 mime 会静默回退 PNG，靠 type 识别这种假成功
      if (blob.type !== mime) throw new Error('当前浏览器不支持编码该格式');

      if (blob.size >= item.file.size) {
        return { ...base, outWidth, outHeight, outMime: mime };
      }

      const ext = MIME_EXT[mime] ?? 'jpg';
      return {
        ...base,
        name: buildCompressedImageName(item.file.name, ext),
        outWidth,
        outHeight,
        outMime: mime,
        kept: false,
        blob,
        saved: savedPercent(item.file.size, blob.size),
      };
    } finally {
      bitmap.close();
    }
  } catch (error) {
    return { ...base, error: error instanceof Error ? error.message : '压缩失败' };
  }
}

/**
 * 按当前设置压缩全部待压缩文件（逐张串行，结果渐进刷新）。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function compressAll(): Promise<void> {
  if (!picked.value.length || compressing.value || maxSideInvalid.value) return;

  compressing.value = true;
  results.value = [];
  const loadingId = toast.loading(`正在压缩 ${picked.value.length} 张…`);

  try {
    const out: CompressResult[] = [];
    for (const item of picked.value) {
      out.push(await compressOne(item));
      results.value = [...out];
    }

    const failed = out.filter((item) => item.error).length;
    if (failed === out.length) {
      toast.error('压缩失败：没有可用的输出');
    } else {
      toast.success(
        `压缩完成：${formatBytes(summary.value.before)} → ${formatBytes(summary.value.after)}` +
          (failed ? `（${failed} 张失败）` : ''),
      );
    }
  } finally {
    toast.dismiss(loadingId);
    compressing.value = false;
  }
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
 * 下载单个压缩结果。
 *
 * @param item 结果条目
 */
function downloadOne(item: CompressResult): void {
  saveBlob(item.blob, item.name);
}

/**
 * 下载全部成功结果：单张直接下载，多张打包 zip（重名自动加序号）。
 *
 * @throws 内部捕获并通过 toast 反馈，不向调用方抛出
 */
async function downloadAll(): Promise<void> {
  const files = results.value.filter((item) => !item.error);
  if (!files.length) return;

  if (files.length === 1) {
    downloadOne(files[0]!);
    return;
  }

  try {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    // zip 内同路径后者会覆盖前者，重名加序号保住每一张
    const used = new Map<string, number>();
    for (const item of files) {
      const count = (used.get(item.name) ?? 0) + 1;
      used.set(item.name, count);
      zip.file(
        count === 1 ? item.name : item.name.replace(/(\.[a-z0-9]+)$/i, `-${count}$1`),
        item.blob,
      );
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    saveBlob(zipBlob, 'compressed-images.zip');
  } catch {
    toast.error('打包下载失败，请逐张下载');
  }
}

/**
 * 待压缩条目的尺寸文案。
 *
 * @param item 待压缩条目
 * @returns 如 `1920 × 1080`，未知时显示 `尺寸未知`
 */
function sizeText(item: PickedImage): string {
  return item.width ? `${item.width} × ${item.height}` : '尺寸未知';
}
</script>

<template>
  <ToolPanel
    title="图片压缩"
    desc="PNG / JPG / WebP / GIF · 质量与尺寸可调 · 全程本地处理"
    icon="image"
  >
    <template #actions>
      <WbButton
        size="sm"
        :disabled="!picked.length || compressing || maxSideInvalid"
        @click="compressAll"
      >
        开始压缩
      </WbButton>
    </template>

    <input
      ref="fileInput"
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif"
      multiple
      hidden
      @change="pickImages"
    />

    <div v-if="!picked.length" class="ic__drop" @click="fileInput?.click()">
      <WbIcon name="upload" :size="18" />
      <span>点击选择图片（可多选）</span>
    </div>

    <template v-else>
      <ul class="ic__list">
        <li v-for="(item, index) in picked" :key="`${item.file.name}-${index}`" class="ic__item">
          <WbTooltip class="ic__name-tip" :content="item.file.name">
            <span class="ic__name">{{ item.file.name }}</span>
          </WbTooltip>
          <span class="ic__meta">{{ sizeText(item) }} · {{ formatBytes(item.file.size) }}</span>
          <button type="button" class="ic__op" aria-label="移除" @click="removeAt(index)">×</button>
        </li>
      </ul>

      <div class="ic__row">
        <WbTooltip v-for="option in FORMAT_OPTIONS" :key="option.value" :content="option.hint">
          <button
            class="ic__chip"
            type="button"
            :class="{ 'is-active': format === option.value }"
            @click="format = option.value"
          >
            {{ option.label }}
          </button>
        </WbTooltip>
      </div>

      <div class="ic__row ic__row--params">
        <span class="ic__label">质量</span>
        <input
          v-model.number="quality"
          class="ic__range"
          type="range"
          min="1"
          max="100"
          :disabled="qualityDisabled"
          aria-label="编码质量"
        />
        <span class="ic__num">{{ quality }}</span>
        <span class="ic__divider" />
        <span class="ic__label">最大边长</span>
        <input
          v-model="maxSideInput"
          class="ic__side"
          type="text"
          inputmode="numeric"
          spellcheck="false"
          placeholder="不限"
          aria-label="最大边长（px）"
        />
        <span class="ic__num">px</span>
      </div>

      <p v-if="maxSideInvalid" class="ic__error">最大边长需为正整数</p>
      <p v-else-if="qualityDisabled" class="ic__hint">
        PNG 为无损格式，质量参数不生效，仅缩小尺寸可减小体积
      </p>
      <p v-else class="ic__hint">GIF 动图将取首帧保存为静态图 · 压缩后更大时自动保留原图</p>

      <template v-if="results.length">
        <p class="ic__summary">
          {{ summary.count }} 张 · {{ formatBytes(summary.before) }} →
          {{ formatBytes(summary.after) }}
          <template v-if="summary.saved > 0">（节省 {{ summary.saved }}%）</template>
        </p>
        <ul class="ic__list">
          <li v-for="(item, index) in results" :key="`r-${index}`" class="ic__item">
            <WbTooltip class="ic__name-tip" :content="item.name">
              <span class="ic__name">{{ item.name }}</span>
            </WbTooltip>
            <span class="ic__meta"
              >{{ formatBytes(item.sourceSize) }} → {{ formatBytes(item.blob.size) }}</span
            >
            <WbTooltip v-if="item.error" :content="item.error">
              <span class="ic__badge ic__badge--error">失败</span>
            </WbTooltip>
            <span v-else-if="item.kept" class="ic__badge">原样保留</span>
            <span v-else class="ic__badge ic__badge--good">-{{ item.saved }}%</span>
            <button type="button" class="ic__op" aria-label="下载" @click="downloadOne(item)">
              ↓
            </button>
          </li>
        </ul>
        <WbButton size="sm" variant="ghost" @click="downloadAll">下载全部（zip）</WbButton>
      </template>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.ic__drop {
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

.ic__list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: @space-2 0;
}

.ic__item {
  display: flex;
  align-items: center;
  gap: 10px;

  padding: 7px 12px;
  border-radius: @radius-sm;
  border: 1px solid var(--wb-glass-border-soft);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

/* WbTooltip 的触发 span 取代原 span 成为 flex 项，需接住 flex: 1 */
.ic__name-tip {
  flex: 1;
  min-width: 0;
}

.ic__name {
  flex: 1;
  min-width: 0;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  .truncate();
}

.ic__meta {
  flex: none;

  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.ic__badge {
  flex: none;
  padding: 2px 8px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);
  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  &--good {
    color: var(--wb-color-success);
    background: color-mix(in srgb, var(--wb-color-success) 14%, transparent);
  }

  &--error {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 14%, transparent);
  }
}

/* 行内小按钮：移除 / 下载 */
.ic__op {
  display: grid;
  place-items: center;

  width: 24px;
  height: 24px;
  border-radius: @radius-sm;

  font-size: 14px;
  color: var(--wb-color-text-3);
  cursor: pointer;

  transition: all 0.15s;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.ic__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: @space-3;
}

/* 选项胶囊：与工具箱页头的 pill 同款视觉 */
.ic__chip {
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

.ic__label {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.ic__range {
  flex: 1;
  min-width: 120px;
  accent-color: var(--wb-color-primary);

  &:disabled {
    opacity: 0.4;
  }
}

.ic__num {
  min-width: 30px;
  font-size: 12px;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
}

.ic__divider {
  align-self: stretch;
  width: 1px;
  margin: 2px 4px;
  background: var(--wb-glass-border-soft);
}

.ic__side {
  .glassy-field(@radius-sm);

  width: 72px;
  padding: 6px 10px;
  font-family: inherit;
  font-variant-numeric: tabular-nums;

  .focus-ring();
}

.ic__hint {
  margin-top: @space-2;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.ic__error {
  margin-top: @space-2;
  font-size: 12px;
  color: var(--wb-color-danger);
}

.ic__summary {
  margin-top: @space-3;
  font-size: 12px;
  font-weight: 600;
  color: var(--wb-color-text-2);
  font-variant-numeric: tabular-nums;
}
</style>
