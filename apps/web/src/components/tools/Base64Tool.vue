<script setup lang="ts">
import { computed, ref } from 'vue';
import { decodeBase64, encodeBase64 } from '@workbench/core';
import { WbButton, WbSwitch, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * Base64 编解码。
 *
 * 两个方向共用一个输入框，靠一个开关切换 —— 因为它本质上是**同一个操作
 * 的两个方向**，分成两个输入框会让人不确定该往哪里贴。
 */

/** 是否把输入当作 base64 解码（关闭时是编码） */
const decoding = ref(false);
/** 是否用 URL 安全变体 */
const urlSafe = ref(false);
const input = ref('');

/** 结果 */
const result = computed(() => {
  if (!input.value) return { ok: true as const, value: '' };

  if (decoding.value) {
    // 解码可能失败（非法字符 / 非法 UTF-8），错误要显示出来
    return decodeBase64(input.value, { urlSafe: urlSafe.value });
  }

  return { ok: true as const, value: encodeBase64(input.value, { urlSafe: urlSafe.value }) };
});

/** 交换：把结果放回输入并切换方向（连续处理时省一步手动复制） */
function swap(): void {
  if (!result.value.ok || !result.value.value) return;
  input.value = result.value.value;
  decoding.value = !decoding.value;
}

/**
 * 复制结果。
 */
async function copy(): Promise<void> {
  if (!result.value.ok || !result.value.value) return;

  try {
    await navigator.clipboard.writeText(result.value.value);
    toast.success('已复制');
  } catch {
    toast.error('复制失败，请手动选择文本');
  }
}
</script>

<template>
  <ToolPanel title="Base64 编解码" desc="文本互转 · URL 安全" icon="repeat">
    <template #actions>
      <WbButton size="sm" variant="ghost" :disabled="!input" @click="swap">交换</WbButton>
      <WbButton size="sm" variant="ghost" :disabled="!input" @click="input = ''">清空</WbButton>
      <WbButton size="sm" :disabled="!result.ok || !result.value" @click="copy">复制结果</WbButton>
    </template>

    <div class="b64__bar">
      <label class="b64__switch">
        <WbSwitch :model-value="decoding" @update:model-value="decoding = $event" />
        <span>{{ decoding ? '解码（Base64 → 文本）' : '编码（文本 → Base64）' }}</span>
      </label>

      <label class="b64__switch">
        <WbSwitch :model-value="urlSafe" @update:model-value="urlSafe = $event" />
        <span>URL 安全（把 + / 换成 - _）</span>
      </label>
    </div>

    <div class="b64">
      <textarea
        v-model="input"
        class="b64__input"
        spellcheck="false"
        :placeholder="decoding ? '粘贴 Base64' : '输入文本（支持中文与 emoji）'"
        aria-label="输入"
      />

      <div class="b64__out">
        <p v-if="!result.ok" class="b64__error">{{ result.error }}</p>
        <pre v-else-if="result.value" class="b64__text">{{ result.value }}</pre>
        <p v-else class="b64__hint">结果会显示在这里</p>
      </div>
    </div>
  </ToolPanel>
</template>

<style scoped lang="less">
.b64__bar {
  display: flex;
  flex-wrap: wrap;
  gap: @space-4;
  margin-bottom: @space-3;
}

.b64__switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
}

.b64 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: @space-3;
}

.b64__input {
  .glassy-field();
  .mono-scroll(260px);

  min-height: 160px;
  resize: vertical;

  .focus-ring();
}

.b64__out {
  display: flex;
  align-items: center;
  min-width: 0;
}

.b64__text {
  .glassy-field();
  .mono-scroll(260px);

  width: 100%;
  min-height: 160px;
  margin: 0;
}

.b64__hint {
  width: 100%;
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}

.b64__error {
  width: 100%;
  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
