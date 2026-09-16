<script setup lang="ts">
import { computed, ref } from 'vue';
import { testRegex } from '@workbench/core';
import { WbButton } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 正则测试。
 *
 * ## 高亮为什么不用 `v-html`
 *
 * 把匹配到的片段拼成 `<mark>` 再 `v-html` 是最省事的写法，但那要求
 * 先把原文做 HTML 转义 —— 而「转义漏了一个字符」的后果是**页面被注入**。
 * 这里改成把原文切成若干段，交给 Vue 渲染 `<span>`：
 * 文本永远走插值（自动转义），结构由模板给出，注入面为零。
 */

const pattern = ref('\\b\\w+@\\w+\\.\\w+\\b');
const text = ref('');
/** 常用标志（`g` 由工具内部强制加上，因为这是个「找出全部匹配」的工具） */
const flags = ref({ i: true, m: false, s: false });

/** 拼出标志串 */
const flagString = computed(() =>
  [flags.value.i ? 'i' : '', flags.value.m ? 'm' : '', flags.value.s ? 's' : ''].join(''),
);

/** 匹配结果 */
const result = computed(() => testRegex(pattern.value, flagString.value, text.value));

/**
 * 把原文切成「命中 / 未命中」的片段。
 *
 * 直接返回分片而不是带下标的列表：模板里用 `v-for` 渲染即可，
 * 不需要在模板中做切片运算。
 *
 * @returns 片段列表
 */
const segments = computed<Array<{ text: string; hit: boolean }>>(() => {
  const source = text.value;
  if (!source) return [];

  const matched = result.value;
  if (!matched.ok || matched.matches.length === 0) return [{ text: source, hit: false }];

  const output: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;

  for (const match of matched.matches) {
    // 零宽匹配没有可渲染的文本，但仍然要保证游标不倒退
    if (match.index > cursor) {
      output.push({ text: source.slice(cursor, match.index), hit: false });
    }

    if (match.text.length > 0) {
      output.push({ text: match.text, hit: true });
    }

    cursor = Math.max(cursor, match.index + match.text.length);
  }

  if (cursor < source.length) output.push({ text: source.slice(cursor), hit: false });

  return output;
});

/**
 * 复制结果清单。
 */
async function copyMatches(): Promise<void> {
  if (!result.value.ok) return;

  const lines = result.value.matches.map(
    (match) =>
      `${match.index}\t${match.text}${match.groups
        .map((group) => `\t$${group.ordinal}=${group.value ?? ''}`)
        .join('')}`,
  );

  try {
    await navigator.clipboard.writeText(lines.join('\n'));
  } catch {
    // 剪贴板被拒时静默失败会让用户以为复制成功了 —— 这里不打算加 toast，
    // 但至少不吞掉异常（控制台里能看到）
    console.warn('[tools] 复制失败');
  }
}
</script>

<template>
  <ToolPanel title="正则测试" desc="实时匹配 · 分组高亮" icon="regex">
    <template #actions>
      <WbButton size="sm" variant="ghost" :disabled="!text" @click="text = ''">清空</WbButton>
      <WbButton
        size="sm"
        :disabled="!result.ok || result.matches.length === 0"
        @click="copyMatches"
      >
        复制匹配
      </WbButton>
    </template>

    <div class="rx__bar">
      <span class="rx__slash">/</span>
      <input v-model="pattern" class="rx__pattern" spellcheck="false" aria-label="正则表达式" />
      <span class="rx__slash">/{{ flagString }}</span>

      <label v-for="key in ['i', 'm', 's'] as const" :key="key" class="rx__flag">
        <input
          type="checkbox"
          :checked="flags[key]"
          @change="flags[key] = ($event.target as HTMLInputElement).checked"
        />
        <span>{{ key }}</span>
      </label>
    </div>

    <textarea
      v-model="text"
      class="rx__input"
      spellcheck="false"
      placeholder="粘贴要匹配的文本"
      aria-label="待匹配文本"
    />

    <p v-if="!result.ok" class="rx__error">{{ result.error }}</p>

    <template v-else>
      <div class="rx__stat">
        <span>
          命中 <strong>{{ result.matches.length }}</strong> 处
        </span>
        <span v-if="result.truncated" class="rx__warn">已达上限，只显示前若干条</span>
      </div>

      <div v-if="text" class="rx__preview">
        <!-- 文本走插值（自动转义），结构由模板给出：注入面为零 -->
        <span v-for="(segment, index) in segments" :key="index" :class="{ rx__hit: segment.hit }">
          {{ segment.text }}
        </span>
      </div>

      <ul v-if="result.matches.length" class="rx__list">
        <li v-for="(match, index) in result.matches.slice(0, 50)" :key="index" class="rx__match">
          <span class="rx__index">#{{ index + 1 }} @{{ match.index }}</span>
          <code class="rx__text">{{ match.text || '（空匹配）' }}</code>
          <span v-for="group in match.groups" :key="group.ordinal" class="rx__group">
            ${{ group.ordinal }}={{ group.value ?? '∅' }}
          </span>
        </li>
      </ul>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.rx__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;

  padding: 6px 10px;
  border-radius: @radius-md;
  border: 1px solid var(--wb-glass-border-soft);

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
}

.rx__slash {
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.rx__pattern {
  flex: 1;
  min-width: 140px;

  background: none;
  border: none;
  outline: none;

  font-family: 'SF Mono', Menlo, Consolas, monospace;
  font-size: 12.5px;
  color: var(--wb-color-text-1);
}

.rx__flag {
  display: inline-flex;
  align-items: center;
  gap: 3px;

  font-size: 11px;
  color: var(--wb-color-text-3);
  cursor: pointer;
}

.rx__input {
  .glassy-field();
  .mono-scroll(200px);

  width: 100%;
  min-height: 120px;
  margin-top: @space-3;
  resize: vertical;

  .focus-ring();
}

.rx__stat {
  display: flex;
  gap: @space-3;
  margin-top: @space-3;

  font-size: 12px;
  color: var(--wb-color-text-3);
}

.rx__warn {
  color: var(--wb-color-warning);
}

.rx__preview {
  .glassy-field();
  .mono-scroll(200px);

  margin-top: 8px;
}

.rx__hit {
  padding: 1px 2px;
  border-radius: 3px;

  color: var(--wb-color-on-primary);
  background: var(--wb-color-primary);
}

.rx__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: @space-3;
  max-height: 200px;
  overflow: auto;
}

.rx__match {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;

  padding: 5px 9px;
  border-radius: @radius-sm;

  font-size: 11.5px;
  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);
}

.rx__index {
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.rx__text {
  font-family: 'SF Mono', Menlo, Consolas, monospace;
  color: var(--wb-color-text-1);
  word-break: break-all;
}

.rx__group {
  color: var(--wb-color-text-3);
  font-family: 'SF Mono', Menlo, Consolas, monospace;
}

.rx__error {
  margin-top: @space-3;
  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
