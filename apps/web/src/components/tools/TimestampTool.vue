<script setup lang="ts">
import { computed, ref } from 'vue';
import { describeTimestamp, parseDateTime, parseTimestamp } from '@workbench/core';
import { WbButton, toast } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 时间戳转换。
 *
 * 只有**一种**输入方式：一个文本框。用 `datetime-local` 之类的原生控件
 * 看起来更友好，但它不接受「年-月-日」这种只有日期的写法，
 * 也不接受带时区的 ISO 串 —— 而粘贴进来的恰恰是这些。
 */

/** 方向：把时间戳变成日期，还是反过来 */
const toDate = ref(true);
const input = ref('');
/** 单位：自动推断 / 强制秒 / 强制毫秒 */
const unit = ref<'auto' | 's' | 'ms'>('auto');

/** 解析结果 */
const parsed = computed(() => {
  if (!input.value) return null;
  if (toDate.value) {
    return parseTimestamp(input.value, unit.value === 'auto' ? undefined : unit.value);
  }
  return null;
});

/** 时间戳展开后的各种表示 */
const view = computed(() => {
  if (!toDate.value || !parsed.value?.ok) return null;
  try {
    return describeTimestamp(parsed.value.ms);
  } catch {
    return null;
  }
});

/** 日期 → 时间戳 */
const dateParsed = computed(() => (toDate.value ? null : parseDateTime(input.value)));

/** 当前时间戳（一键填入） */
function useNow(): void {
  input.value = toDate.value ? String(Date.now()) : '';
}

/**
 * 复制。
 *
 * @param text 要复制的内容
 */
async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制');
  } catch {
    toast.error('复制失败，请手动选择文本');
  }
}
</script>

<template>
  <ToolPanel title="时间戳转换" desc="秒 / 毫秒 ↔ 日期" icon="clock">
    <template #actions>
      <WbButton size="sm" variant="ghost" @click="input = ''">清空</WbButton>
      <WbButton v-if="toDate" size="sm" variant="ghost" @click="useNow">填入当前</WbButton>
    </template>

    <div class="ts__bar">
      <WbButton
        size="sm"
        :variant="toDate ? 'primary' : 'glass'"
        @click="
          () => {
            toDate = true;
            input = '';
          }
        "
      >
        时间戳 → 日期
      </WbButton>
      <WbButton
        size="sm"
        :variant="toDate ? 'glass' : 'primary'"
        @click="
          () => {
            toDate = false;
            input = '';
          }
        "
      >
        日期 → 时间戳
      </WbButton>

      <select v-if="toDate" v-model="unit" class="ts__select" aria-label="单位">
        <option value="auto">自动判断</option>
        <option value="s">按秒</option>
        <option value="ms">按毫秒</option>
      </select>
    </div>

    <input
      v-model="input"
      class="ts__input"
      spellcheck="false"
      :placeholder="toDate ? '例如 1700000000' : '例如 2026-09-16 08:30'"
      aria-label="输入"
    />

    <!-- 时间戳 → 日期 -->
    <template v-if="toDate">
      <p v-if="parsed && !parsed.ok" class="ts__error">{{ parsed.error }}</p>
      <p v-else-if="parsed && view && !view" class="ts__error">超出可表示的日期范围</p>

      <dl v-else-if="view" class="ts__grid">
        <div class="ts__row">
          <dt>本地时间</dt>
          <dd>
            {{ view.local }}
            <span class="ts__dim">{{ view.weekday }}</span>
          </dd>
        </div>
        <div class="ts__row">
          <dt>ISO 8601</dt>
          <dd>
            <code>{{ view.iso }}</code>
          </dd>
        </div>
        <div class="ts__row">
          <dt>相对现在</dt>
          <dd>{{ view.relative }}</dd>
        </div>
        <div class="ts__row">
          <dt>秒</dt>
          <dd>
            <code>{{ view.seconds }}</code>
            <WbButton size="sm" variant="ghost" @click="copy(String(view.seconds))">复制</WbButton>
          </dd>
        </div>
        <div class="ts__row">
          <dt>毫秒</dt>
          <dd>
            <code>{{ view.ms }}</code>
            <WbButton size="sm" variant="ghost" @click="copy(String(view.ms))">复制</WbButton>
          </dd>
        </div>
        <!-- 推断结果要说明是推断的：差 1000 倍的事不能让人猜 -->
        <p v-if="parsed?.ok && parsed.inferred" class="ts__note">
          单位是按数量级推断的（{{ parsed.unit === 's' ? '秒' : '毫秒' }}）。判断错了就手动选一下。
        </p>
      </dl>

      <p v-else class="ts__hint">输入时间戳，结果会显示在这里</p>
    </template>

    <!-- 日期 → 时间戳 -->
    <template v-else>
      <dl v-if="dateParsed !== null" class="ts__grid">
        <div class="ts__row">
          <dt>毫秒</dt>
          <dd>
            <code>{{ dateParsed }}</code>
            <WbButton size="sm" variant="ghost" @click="copy(String(dateParsed))">复制</WbButton>
          </dd>
        </div>
        <div class="ts__row">
          <dt>秒</dt>
          <dd>
            <code>{{ Math.floor(dateParsed / 1000) }}</code>
            <WbButton
              size="sm"
              variant="ghost"
              @click="copy(String(Math.floor(dateParsed / 1000)))"
            >
              复制
            </WbButton>
          </dd>
        </div>
        <p class="ts__note">
          按<strong>本地时间</strong>理解（与 <code>2026/09/16</code> 这类写法一致，不受时区影响）。
        </p>
      </dl>

      <p v-else-if="input" class="ts__error">
        无法识别这个日期。支持 `2026-09-16`、`2026/09/16 08:30`、`2026-09-16T08:30:15`
      </p>
      <p v-else class="ts__hint">输入日期，结果会显示在这里</p>
    </template>
  </ToolPanel>
</template>

<style scoped lang="less">
.ts__bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: @space-2;
  margin-bottom: @space-3;
}

.ts__select {
  .glassy-field(@radius-pill);

  padding: 4px 9px;
  font-family: inherit;
  font-size: 11.5px;
  cursor: pointer;
}

.ts__input {
  .glassy-field();

  width: 100%;
  .focus-ring();
}

.ts__grid {
  margin-top: @space-3;
}

.ts__row {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 7px 0;
  border-bottom: 1px solid var(--wb-glass-border-soft);

  dt {
    flex: none;
    width: 76px;

    font-size: 12px;
    color: var(--wb-color-text-3);
  }

  dd {
    display: flex;
    align-items: center;
    gap: @space-2;
    flex: 1;
    min-width: 0;

    font-size: 13px;
    color: var(--wb-color-text-1);
    word-break: break-all;

    code {
      font-family: 'SF Mono', Menlo, Consolas, monospace;
      font-size: 12.5px;
    }
  }
}

.ts__dim {
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.ts__note {
  margin-top: @space-3;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.ts__hint {
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}

.ts__error {
  margin-top: @space-3;
  padding: 10px 12px;
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-1);

  background: color-mix(in srgb, var(--wb-color-warning) 14%, transparent);
}
</style>
