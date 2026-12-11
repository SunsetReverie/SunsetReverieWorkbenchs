<script setup lang="ts">
import { computed, ref } from 'vue';
import { describeColor, readableTextColor } from '@workbench/core';
import { WbButton, WbTooltip, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 颜色工具。
 *
 * 输入框与取色器**双向同步**：粘贴一个 HEX 会更新取色器，
 * 拖取色器也会更新文本框。两者共用同一个来源（`input`），
 * 各自维护一份状态就必然出现「文本框与取色器显示的颜色不一样」。
 */

const input = ref('#3b82f6');

const result = computed(() => describeColor(input.value));

/** 取色器可用的十六进制（取色器只认 `#rrggbb`） */
const pickerValue = computed(() => (result.value.ok ? result.value.view.hex : '#000000'));

/** 前景色建议 */
const onColor = computed(() =>
  result.value.ok ? readableTextColor(result.value.view.rgb) : '#000000',
);

/**
 * 取色器变化。
 *
 * @param event 事件
 */
function onPick(event: Event): void {
  input.value = (event.target as HTMLInputElement).value;
}

/**
 * 复制。
 *
 * @param text 内容
 */
async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    toast.error('复制失败，请手动选择文本');
  }
}

/** 常用色（点一下就能试） */
const PRESETS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#a855f7', '#64748b'];
</script>

<template>
  <ToolPanel title="颜色工具" desc="HEX / RGB / HSL 转换" icon="palette">
    <template #actions>
      <WbButton size="sm" variant="ghost" :disabled="!result.ok" @click="input = pickerValue">
        重置
      </WbButton>
    </template>

    <div class="color__bar">
      <input
        v-model="input"
        class="color__input"
        spellcheck="false"
        placeholder="#3b82f6 / rgb(59,130,246) / hsl(217,91%,60%)"
        aria-label="颜色"
      />
      <input
        type="color"
        class="color__picker"
        :value="pickerValue"
        aria-label="取色器"
        @input="onPick"
      />
    </div>

    <div class="color__presets">
      <WbTooltip v-for="preset in PRESETS" :key="preset" :content="preset">
        <button
          class="color__preset"
          type="button"
          :style="{ background: preset }"
          :aria-label="`颜色 ${preset}`"
          @click="input = preset"
        />
      </WbTooltip>
    </div>

    <p v-if="!result.ok" class="color__error">{{ result.error }}</p>

    <template v-else>
      <div class="color__view">
        <div class="color__swatch" :style="{ background: result.view.hexWithAlpha }">
          <span :style="{ color: onColor }">示例文字</span>
        </div>

        <dl class="color__grid">
          <div
            v-for="item in [
              { label: 'HEX', value: result.view.hex },
              { label: 'RGB', value: result.view.rgbText },
              { label: 'HSL', value: result.view.hslText },
              { label: '前景色', value: onColor },
            ]"
            :key="item.label"
            class="color__row"
          >
            <dt>{{ item.label }}</dt>
            <dd>
              <code>{{ item.value }}</code>
              <WbButton size="sm" variant="ghost" @click="copy(item.value)">复制</WbButton>
            </dd>
          </div>
        </dl>
      </div>

      <p class="color__note">
        色卡上的「示例文字」用的是按对比度算出来的前景色 ——
        中亮度色上不能只比亮度阈值，否则会选到看不清的那个。
      </p>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.color__bar {
  display: flex;
  align-items: center;
  gap: @space-2;
}

.color__input {
  .glassy-field();

  flex: 1;
  min-width: 0;
  .focus-ring();
}

.color__picker {
  flex: none;
  width: 42px;
  height: 36px;
  padding: 2px;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);
  cursor: pointer;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

.color__presets {
  display: flex;
  gap: 6px;
  margin-top: 9px;
}

.color__preset {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  cursor: pointer;

  .focus-ring();
}

.color__view {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: @space-3;
  margin-top: @space-3;
}

.color__swatch {
  display: grid;
  place-items: center;

  min-height: 128px;
  border-radius: @radius-lg;

  span {
    font-size: 13px;
    font-weight: 600;
  }
}

.color__row {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 7px 0;
  border-bottom: 1px solid var(--wb-glass-border-soft);

  dt {
    flex: none;
    width: 54px;

    font-size: 12px;
    color: var(--wb-color-text-3);
  }

  dd {
    display: flex;
    align-items: center;
    gap: @space-2;
    flex: 1;
    min-width: 0;

    code {
      flex: 1;
      min-width: 0;

      font-family: 'SF Mono', Menlo, Consolas, monospace;
      font-size: 12.5px;
      color: var(--wb-color-text-1);
      user-select: all;
      word-break: break-all;
    }
  }
}

.color__note {
  margin-top: @space-3;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.color__error {
  margin-top: @space-3;
  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
