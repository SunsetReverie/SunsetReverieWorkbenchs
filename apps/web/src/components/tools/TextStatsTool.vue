<script setup lang="ts">
import { computed, ref } from 'vue';
import { analyzeText } from '@workbench/core';
import { WbButton } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * 字数统计。
 *
 * 同时给出「字符数 / 不含空格 / 词数」三个口径，而不是替用户挑一个
 * 「标准答案」—— 投稿按字符数、排版关心不含空格、中英混排才看词数，
 * 只给一个数必然有人觉得不对。
 */

const text = ref('');

const stats = computed(() => analyzeText(text.value));

/** 词频里最大的计数（用来画进度条） */
const maxCount = computed(() => stats.value.topWords[0]?.count ?? 1);
</script>

<template>
  <ToolPanel title="字数统计" desc="字数 · 单字频次 · 行数" icon="type">
    <template #actions>
      <WbButton size="sm" variant="ghost" :disabled="!text" @click="text = ''">清空</WbButton>
    </template>

    <textarea
      v-model="text"
      class="ts-text__input"
      placeholder="粘贴或输入文本"
      aria-label="文本"
    />

    <template v-if="text">
      <dl class="ts-text__grid">
        <div class="ts-text__cell">
          <dt>字符数</dt>
          <dd>{{ stats.chars }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>不含空格</dt>
          <dd>{{ stats.charsNoSpace }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>词数</dt>
          <dd>{{ stats.words }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>中日韩字符</dt>
          <dd>{{ stats.cjkChars }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>行数</dt>
          <dd>{{ stats.lines }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>段落</dt>
          <dd>{{ stats.paragraphs }}</dd>
        </div>
        <div class="ts-text__cell">
          <dt>阅读时长</dt>
          <dd>{{ stats.readingMinutes }} 分钟</dd>
        </div>
      </dl>

      <section v-if="stats.topWords.length" class="ts-text__freq">
        <h3>
          高频项
          <!-- 说清是「单字」而不是「词」：中文没做分词，叫词频是骗人 -->
          <span>中日韩按<strong>单字</strong>统计，拉丁按单词</span>
        </h3>

        <ul class="ts-text__list">
          <li v-for="item in stats.topWords" :key="item.word" class="ts-text__word">
            <span class="ts-text__w">{{ item.word }}</span>
            <span class="ts-text__bar">
              <i :style="{ width: `${(item.count / maxCount) * 100}%` }" />
            </span>
            <span class="ts-text__c">{{ item.count }}</span>
          </li>
        </ul>
      </section>
    </template>

    <p v-else class="ts-text__hint">输入文本后显示统计结果</p>
  </ToolPanel>
</template>

<style scoped lang="less">
.ts-text__input {
  .glassy-field();

  width: 100%;
  min-height: 150px;
  resize: vertical;

  .focus-ring();
}

.ts-text__grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(104px, 1fr));
  gap: @space-2;
  margin-top: @space-3;
}

.ts-text__cell {
  padding: 9px 11px;
  border-radius: @radius-md;

  background: color-mix(in srgb, var(--wb-color-text-3) 8%, transparent);

  dt {
    font-size: 11px;
    color: var(--wb-color-text-3);
  }

  dd {
    margin-top: 3px;
    font-size: 17px;
    font-weight: 600;
    color: var(--wb-color-text-1);
    font-variant-numeric: tabular-nums;
  }
}

.ts-text__freq {
  margin-top: @space-4;

  h3 {
    display: flex;
    align-items: baseline;
    gap: @space-3;

    font-size: 12.5px;
    font-weight: 600;
    color: var(--wb-color-text-1);

    span {
      font-size: 11px;
      font-weight: 400;
      color: var(--wb-color-text-3);
    }
  }
}

.ts-text__list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 9px;
}

.ts-text__word {
  display: flex;
  align-items: center;
  gap: @space-3;
}

.ts-text__w {
  flex: none;
  width: 84px;

  font-size: 12px;
  color: var(--wb-color-text-2);

  .truncate();
}

.ts-text__bar {
  flex: 1;
  height: 6px;
  border-radius: @radius-pill;
  overflow: hidden;

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);

  i {
    display: block;
    height: 100%;
    border-radius: @radius-pill;
    background: var(--wb-gradient);
    transition: width 0.2s ease;
  }
}

.ts-text__c {
  flex: none;
  width: 34px;
  text-align: right;

  font-size: 11.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.ts-text__hint {
  padding: @space-5 0;
  font-size: 12.5px;
  text-align: center;
  color: var(--wb-color-text-3);
}
</style>
