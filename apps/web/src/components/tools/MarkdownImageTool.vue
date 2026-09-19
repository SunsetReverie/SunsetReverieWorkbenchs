<script setup lang="ts">
import { computed, ref } from 'vue';
import { toBlob } from 'html-to-image';
import { WbButton, toast } from '@workbench/ui';
import { renderMarkdown } from '../../lib/markdown';
import ToolPanel from './ToolPanel.vue';

/**
 * Markdown 导出图片（分享长图）。
 *
 * ## 排版必须与笔记预览一致
 *
 * 渲染走 `lib/markdown.ts` 那唯一一份配置，排版用 ui 的
 * `.markdown-body()`（笔记预览也在用）—— 「所见即所得」是这类
 * 功能唯一的卖点，两处样式一旦分家，导出图就成了另一个东西。
 *
 * ## 白纸场景要重绑主题变量
 *
 * 导出图是**白底**的（聊天工具里深色底的图既刺眼又难读）。
 * 但 `.markdown-body()` 是按玻璃卡上的正文设计的，用的是
 * `--wb-color-text-*` 这类主题变量 —— 深色主题下它们是浅色，
 * 直接画到白纸上就是一片看不见。因此 `.md-image__paper` 里
 * 把这几个变量按亮色重绑，浅色/深色主题导出结果完全一致。
 */

/** 导出宽度档位（长图分享常用宽度） */
const WIDTHS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 640, label: '640' },
  { value: 800, label: '800' },
  { value: 1080, label: '1080' },
];

/** 首次进入给一段能展示全部排版的示例 */
const SAMPLE = [
  '# 周报 · 第 38 周',
  '',
  '> 排版与笔记预览完全一致 —— 预览里什么样，导出的图就什么样。',
  '',
  '## 本周完成',
  '',
  '- 工具箱接入二维码与 Diff',
  '- 看板柱状图支持按周 / 月聚合',
  '',
  '## 数据',
  '',
  '| 项目 | 数量 |',
  '| --- | --- |',
  '| 专注时长 | 12.5h |',
  '| 完成待办 | 23 |',
  '',
  '```js',
  "console.log('导出的是 2 倍图，贴到聊天里不会糊');",
  '```',
].join('\n');

const source = ref(SAMPLE);
const width = ref(640);
const exporting = ref(false);

/** 预览节点（也就是导出的节点） */
const paperRef = ref<HTMLElement | null>(null);

/** 渲染后的 HTML（与笔记预览同一份配置） */
const html = computed(() => renderMarkdown(source.value));

/**
 * 导出 PNG。
 *
 * 用 2 倍图：分享到手机上看时，1 倍图上的小字会糊成一团。
 */
async function exportPng(): Promise<void> {
  const node = paperRef.value;
  if (!node || !source.value.trim() || exporting.value) return;

  exporting.value = true;

  try {
    const blob = await toBlob(node, {
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      // 代码块上的「复制」按钮是给屏幕用的，不该出现在导出的图里
      filter: (element) =>
        !(element instanceof HTMLElement && element.classList.contains('md-code__copy')),
    });

    if (!blob) {
      toast.error('导出失败，请重试');
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

    link.href = url;
    link.download = `markdown-${stamp}.png`;
    link.click();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('已导出 PNG');
  } catch {
    toast.error('导出失败，请重试');
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <ToolPanel title="Markdown 导出图片" desc="分享长图 · 排版与笔记预览一致" icon="image">
    <template #actions>
      <WbButton size="sm" :disabled="!source.trim() || exporting" @click="exportPng">
        {{ exporting ? '导出中…' : '导出 PNG' }}
      </WbButton>
    </template>

    <div class="md-image__layout">
      <div class="md-image__editor">
        <div class="md-image__bar">
          <span class="md-image__label">Markdown</span>

          <div class="md-image__widths">
            <span class="md-image__label">宽度</span>
            <button
              v-for="item in WIDTHS"
              :key="item.value"
              class="md-image__chip"
              type="button"
              :class="{ 'is-active': width === item.value }"
              @click="width = item.value"
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <textarea
          v-model="source"
          class="md-image__input"
          spellcheck="false"
          placeholder="在这里写 Markdown…"
          aria-label="Markdown 源文本"
        />
      </div>

      <div class="md-image__preview">
        <!-- 这张「纸」就是导出节点：白底 + 固定宽度 -->
        <div ref="paperRef" class="md-image__paper" :style="{ width: `${width}px` }">
          <!-- eslint-disable-next-line vue/no-v-html -- 内容来自 renderMarkdown（html:false，已转义） -->
          <div class="md-image__body" v-html="html" />
        </div>
      </div>
    </div>
  </ToolPanel>
</template>

<style scoped lang="less">
.md-image__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: @space-3;
}

.bp-lg({
  .md-image__layout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
});

.md-image__editor {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.md-image__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 6px;
}

.md-image__label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--wb-color-text-3);
}

.md-image__widths {
  display: flex;
  align-items: center;
  gap: 5px;
}

.md-image__chip {
  min-width: 38px;
  padding: 3px 9px;
  border-radius: @radius-pill;
  border: 1px solid var(--wb-glass-border-soft);

  font-size: 11px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  transition: all 0.2s;

  .focus-ring();

  &.is-active {
    font-weight: 600;
    color: var(--wb-color-on-primary);
    border-color: transparent;
    background: var(--wb-gradient);
  }
}

.md-image__input {
  .glassy-field(@radius-sm);

  width: 100%;
  min-height: 240px;
  padding: 10px 13px;
  resize: vertical;

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.7;

  .focus-ring();
}

.md-image__preview {
  display: flex;
  justify-content: center;
  min-width: 0;
  overflow: auto;
}

/*
 * 导出用的「纸」。
 *
 * 这里重绑主题变量（见组件说明）：.markdown-body() 的规则是按
 * 玻璃卡正文设计的，深色主题下那些变量是浅色 —— 直接画到白纸上会看不见。
 */
.md-image__paper {
  --wb-color-text-1: #1b1e33;
  --wb-color-text-2: #3d4260;
  --wb-color-text-3: #6b7190;
  --wb-glass-border-soft: rgba(27, 30, 51, 0.14);
  --wb-gradient-soft: linear-gradient(135deg, rgba(139, 92, 246, 0.09), rgba(109, 139, 255, 0.09));

  max-width: 100%;
  padding: 28px 32px;
  border-radius: @radius-md;

  background: #fff;
  box-shadow: var(--wb-shadow-sm);
}

.md-image__body {
  font-size: 14px;
  line-height: 1.8;

  .markdown-body();
}
</style>
