<script setup lang="ts">
import { computed, ref } from 'vue';
import { encode, renderSVG } from 'uqr';
import { WbButton, WbTooltip, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 二维码生成。
 *
 * ## 关于 `v-html`
 *
 * 这是全项目**第二处** `v-html`（第一处是 `WbIcon`），理由同样是内容受控：
 * `uqr` 输出的是纯几何 `<rect>`/`<path>`，不含任何用户文本 ——
 * 输入只影响矩阵的填充与否，不会被拼进 SVG 标记里。
 *
 * ## 为什么默认选 M 级纠错
 *
 * L 级只要 7% 容错，贴在设备上被磨损一点就可能扫不出来；
 * H 级容错 30% 但同样内容需要更大的码（模块更多、更密）。
 * M（15%）是绝大多数场景的平衡点，需要贴 logo 时用户再手动升到 H。
 */

/** 纠错级别 */
const LEVELS: ReadonlyArray<{ value: 'L' | 'M' | 'Q' | 'H'; label: string; hint: string }> = [
  { value: 'L', label: 'L', hint: '容错 7%（码最小）' },
  { value: 'M', label: 'M', hint: '容错 15%（推荐）' },
  { value: 'Q', label: 'Q', hint: '容错 25%' },
  { value: 'H', label: 'H', hint: '容错 30%（可贴 logo）' },
];

/** 导出位图的边长档位（预览是矢量，不受它影响） */
const SIZES: ReadonlyArray<{ value: number; label: string }> = [
  { value: 8, label: '小' },
  { value: 12, label: '中' },
  { value: 20, label: '大' },
];

/**
 * 静区（白边）宽度，单位是**模块数**而不是像素 ——
 * 白边的实际宽度 = 模块数 × 导出尺寸，所以像素值会随上面那档一起变，
 * 用模块数表达才与 QR 规范（要求 ≥ 4 个模块）对得上。
 */
const BORDERS: ReadonlyArray<{ value: number; label: string; hint: string }> = [
  { value: 1, label: '1', hint: '1 模块 · 最紧凑（贴图排版时用）' },
  { value: 2, label: '2', hint: '2 模块 · 紧凑' },
  { value: 4, label: '4', hint: '4 模块 · QR 规范推荐的最小静区' },
  { value: 6, label: '6', hint: '6 模块 · 宽松（周围有其他图案时更稳）' },
];

const text = ref('https://example.com');
const level = ref<'L' | 'M' | 'Q' | 'H'>('M');
const pixelSize = ref(12);
const border = ref(2);

/** 编码结果（数据太长时 uqr 会抛错） */
const result = computed(() => {
  if (!text.value) return null;

  try {
    return {
      ok: true as const,
      qr: encode(text.value, { ecc: level.value, border: border.value }),
    };
  } catch (error) {
    return { ok: false as const, message: error instanceof Error ? error.message : '内容过长' };
  }
});

/** 预览与下载共用的 SVG 标记 */
const svgMarkup = computed(() => {
  if (!text.value || !result.value?.ok) return '';

  try {
    return renderSVG(text.value, {
      ecc: level.value,
      border: border.value,
      pixelSize: pixelSize.value,
      // 纯黑纯白：扫不出来才是最糟的体验，美化留给后续需求
      blackColor: '#000000',
      whiteColor: '#ffffff',
    });
  } catch {
    return '';
  }
});

/** 导出的文件名（用时间戳避免连续下载互相覆盖） */
function fileName(extension: string): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `qrcode-${stamp}.${extension}`;
}

/**
 * 用 Blob 触发下载。
 *
 * @param blob 文件内容
 * @param name 文件名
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
 * 下载 SVG（矢量，放多大都清晰）。
 */
function downloadSvg(): void {
  saveBlob(new Blob([svgMarkup.value], { type: 'image/svg+xml' }), fileName('svg'));
}

/**
 * 下载 PNG。
 *
 * SVG 不能直接下载成位图，走「Blob → Image → canvas」这条标准链路：
 * 因为 SVG 是本地生成的 data 源，不存在跨域污染画布的问题。
 */
function downloadPng(): void {
  const svg = svgMarkup.value;
  if (!svg) return;

  const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  const image = new Image();

  image.onload = () => {
    const canvas = document.createElement('canvas');
    // 直接按像素尺寸画：SVG 的 width/height 已经是 pixelSize × 模块数
    canvas.width = image.width;
    canvas.height = image.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      toast.error('当前浏览器不支持导出 PNG');
      URL.revokeObjectURL(url);
      return;
    }

    ctx.drawImage(image, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) saveBlob(blob, fileName('png'));
      else toast.error('导出 PNG 失败');

      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  image.onerror = () => {
    toast.error('导出 PNG 失败');
    URL.revokeObjectURL(url);
  };

  image.src = url;
}
</script>

<template>
  <ToolPanel title="二维码生成" desc="文本 / 链接 / 名片 · 可导出 SVG 或 PNG" icon="view-grid">
    <template #actions>
      <WbButton size="sm" variant="ghost" :disabled="!svgMarkup" @click="downloadSvg">
        下载 SVG
      </WbButton>
      <WbButton size="sm" :disabled="!svgMarkup" @click="downloadPng">下载 PNG</WbButton>
    </template>

    <input
      v-model="text"
      class="qr__input"
      type="text"
      spellcheck="false"
      placeholder="输入要编码的内容，如 https://example.com"
      aria-label="二维码内容"
    />

    <div class="qr__options">
      <div class="qr__group">
        <span class="qr__group-label">纠错</span>
        <WbTooltip v-for="item in LEVELS" :key="item.value" :content="item.hint">
          <button
            class="qr__chip"
            type="button"
            :class="{ 'is-active': level === item.value }"
            @click="level = item.value"
          >
            {{ item.label }}
          </button>
        </WbTooltip>
      </div>

      <div class="qr__group">
        <span class="qr__group-label">白边</span>
        <WbTooltip v-for="item in BORDERS" :key="item.value" :content="item.hint">
          <button
            class="qr__chip"
            type="button"
            :class="{ 'is-active': border === item.value }"
            @click="border = item.value"
          >
            {{ item.label }}
          </button>
        </WbTooltip>
      </div>

      <div class="qr__group">
        <span class="qr__group-label">导出尺寸</span>
        <button
          v-for="item in SIZES"
          :key="item.value"
          class="qr__chip"
          type="button"
          :class="{ 'is-active': pixelSize === item.value }"
          @click="pixelSize = item.value"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div v-if="result && !result.ok" class="qr__error">
      内容太长，放不进二维码：{{ result.message }}
    </div>

    <div v-else-if="svgMarkup" class="qr__preview">
      <!-- eslint-disable-next-line vue/no-v-html -- 内容由 uqr 生成的纯图形，不含用户文本（见文件头说明） -->
      <div class="qr__canvas" v-html="svgMarkup" />

      <p v-if="result?.ok" class="qr__meta">
        版本 V{{ result.qr.version }} · {{ result.qr.size }}×{{ result.qr.size }} 模块 ·
        {{ level }} 级纠错 · 白边 {{ border }} 模块
      </p>
    </div>

    <p v-else class="qr__empty">输入内容后这里会出现二维码。</p>
  </ToolPanel>
</template>

<style scoped lang="less">
.qr__input {
  .glassy-field(@radius-sm);

  width: 100%;
  padding: 9px 13px;
  font-family: inherit;

  .focus-ring();
}

.qr__options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: @space-3;
  margin-top: @space-3;
}

.qr__group {
  display: flex;
  align-items: center;
  gap: 5px;
}

.qr__group-label {
  margin-right: 3px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.qr__chip {
  min-width: 32px;
  padding: 4px 10px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 11.5px;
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

.qr__preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  margin-top: @space-4;
}

/* 白底是二维码的组成部分（静区必须白且足够宽），不能用玻璃底 */
.qr__canvas {
  display: grid;
  place-items: center;

  padding: 12px;
  border-radius: @radius-md;
  background: #fff;
  box-shadow: var(--wb-shadow-sm);

  :deep(svg) {
    display: block;
    width: 208px;
    height: 208px;
  }
}

.qr__meta {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.qr__error {
  margin-top: @space-3;
  padding: 11px 13px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-danger);

  background: color-mix(in srgb, var(--wb-color-danger) 11%, transparent);
}

.qr__empty {
  margin-top: @space-3;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}
</style>
