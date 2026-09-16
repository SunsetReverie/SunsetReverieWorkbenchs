<script setup lang="ts">
import { computed, ref } from 'vue';
import { formatBytes, formatJson } from '@workbench/core';
import { WbButton, WbIcon, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * JSON 格式化。
 *
 * 三种输出共用一个入口：**先解析一次**，成功后才渲染。
 * 不这么做的话，「压缩」会在非法 JSON 上给出一个看起来像结果的字符串，
 * 而用户会以为它生效了。
 */

const input = ref('');
const indent = ref(2);

/** 按当前缩进解析 */
const result = computed(() => formatJson(input.value, indent.value));

/** 输出文本（失败时为空） */
const output = computed(() => (result.value.ok ? result.value.value : ''));

/**
 * 复制输出。
 */
async function copy(): Promise<void> {
  if (!output.value) return;

  try {
    await navigator.clipboard.writeText(output.value);
    toast.success('已复制');
  } catch {
    // 剪贴板可能因权限被拒（非安全上下文 / 用户未授权），如实告知
    toast.error('复制失败，请手动选择文本');
  }
}

/**
 * 清空。
 */
function clear(): void {
  input.value = '';
}

/** 粘贴示例：第一次进来时空白的面板没什么用，给一个能立刻上手的例子 */
const SAMPLE = '{"name":"workbench","tools":["json","regex"],"nested":{"ok":true}}';

/**
 * 填入示例。
 */
function loadSample(): void {
  input.value = SAMPLE;
}
</script>

<template>
  <ToolPanel title="JSON 格式化" desc="校验 · 压缩 · 格式化" icon="braces">
    <template #actions>
      <WbButton size="sm" variant="ghost" @click="loadSample">示例</WbButton>
      <WbButton size="sm" variant="ghost" :disabled="!input" @click="clear">清空</WbButton>
      <WbButton size="sm" :disabled="!output" @click="copy">复制结果</WbButton>
    </template>

    <div class="json">
      <div class="json__col">
        <div class="json__bar">
          <span class="json__label">输入</span>
          <select v-model.number="indent" class="json__select" aria-label="缩进">
            <option :value="2">缩进 2 空格</option>
            <option :value="4">缩进 4 空格</option>
            <option :value="0">压缩成一行</option>
          </select>
        </div>

        <textarea
          v-model="input"
          class="json__input"
          spellcheck="false"
          placeholder="粘贴 JSON，例如 {&quot;a&quot;:1}"
          aria-label="JSON 输入"
        />
      </div>

      <div class="json__col">
        <div class="json__bar">
          <span class="json__label">结果</span>
          <!-- 统计只在成功时出现：失败时给「0 个键」没有任何意义 -->
          <span v-if="result.ok" class="json__stats">
            {{ result.keys }} 个键 · {{ formatBytes(result.bytes) }}
          </span>
        </div>

        <p v-if="!input" class="json__hint">在上方粘贴 JSON</p>

        <!-- 失败时把错误放在**结果区**而不是输入区：
             用户的视线本来就落在「为什么没有结果」上 -->
        <p v-else-if="!result.ok" class="json__error">
          <WbIcon name="alert" :size="14" />
          {{ result.error }}
        </p>

        <pre v-else class="json__output">{{ output }}</pre>
      </div>
    </div>
  </ToolPanel>
</template>

<style scoped lang="less">
.json {
  display: grid;
  /*
   * 用 auto-fit 而不是媒体查询：两列在窄屏自动塌成一列，
   * 不依赖 `data-bp`（那个桶是**精确匹配**，只写一个桶会在中间几档漏掉）。
   */
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: @space-3;
}

.json__col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.json__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-2;

  margin-bottom: 6px;
}

.json__label {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.json__stats {
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.json__select {
  .glassy-field(@radius-pill);

  padding: 3px 8px;
  font-family: inherit;
  font-size: 11px;
  cursor: pointer;
}

.json__input {
  .glassy-field();
  .mono-scroll(340px);

  flex: 1;
  min-height: 220px;
  resize: vertical;

  .focus-ring();
}

.json__output {
  .glassy-field();
  .mono-scroll(340px);

  flex: 1;
  min-height: 220px;
  margin: 0;
}

.json__hint {
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}

.json__error {
  display: flex;
  align-items: center;
  gap: 7px;

  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
