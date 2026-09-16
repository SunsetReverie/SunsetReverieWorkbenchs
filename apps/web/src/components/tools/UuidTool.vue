<script setup lang="ts">
import { ref } from 'vue';
import { uuidBatch, uuidV4 } from '@workbench/core';
import { WbButton, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * UUID 生成器。
 *
 * 「生成」是个瞬间动作，因此这里是**命令式**的：点一次生成一批，
 * 而不是像其它工具那样随输入实时更新 —— 实时更新的话，
 * 你刚复制走的那一批在光标一动之后就变了。
 */

const count = ref(5);
const list = ref<string[]>([uuidV4()]);

/**
 * 生成一批。
 */
function generate(): void {
  list.value = uuidBatch(count.value);
}

/**
 * 复制全部。
 */
async function copyAll(): Promise<void> {
  try {
    await navigator.clipboard.writeText(list.value.join('\n'));
    toast.success(`已复制 ${list.value.length} 个`);
  } catch {
    toast.error('复制失败，请手动选择文本');
  }
}
</script>

<template>
  <ToolPanel title="UUID 生成器" desc="v4 · 批量生成复制" icon="hash">
    <template #actions>
      <WbButton size="sm" variant="glass" @click="copyAll">复制全部</WbButton>
      <WbButton size="sm" @click="generate">生成</WbButton>
    </template>

    <div class="uuid__bar">
      <label class="uuid__count">
        <span>数量</span>
        <input v-model.number="count" type="number" min="1" max="1000" class="uuid__number" />
      </label>
      <span class="uuid__note">v4 随机（用的是密码学安全的随机源，不是 Math.random）</span>
    </div>

    <ul class="uuid__list">
      <li v-for="(id, index) in list" :key="id" class="uuid__item">
        <span class="uuid__index">{{ index + 1 }}</span>
        <code class="uuid__value">{{ id }}</code>
      </li>
    </ul>
  </ToolPanel>
</template>

<style scoped lang="less">
.uuid__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: @space-3;
  margin-bottom: @space-3;
}

.uuid__count {
  display: inline-flex;
  align-items: center;
  gap: 7px;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
}

.uuid__number {
  .glassy-field(@radius-pill);

  width: 76px;
  padding: 4px 9px;
  font-family: inherit;
  cursor: text;

  .focus-ring();
}

.uuid__note {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.uuid__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 420px;
  overflow: auto;
}

.uuid__item {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 7px 11px;
  border-radius: @radius-sm;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.uuid__index {
  flex: none;
  width: 26px;

  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.uuid__value {
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  color: var(--wb-color-text-1);
  user-select: all;
}
</style>
