<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { formatLocalDate } from '@workbench/core';
import { MOOD_EMOJIS, MOOD_KEYS, MOOD_LABELS, type MoodKey } from '@workbench/shared';
import { WbButton, WbCard, WbTextarea, toast } from '@workbench/ui';
import { useMoodStore } from '../stores/mood';

/**
 * 今日心情。
 *
 * 一天一条、按本地日期覆盖；这里的日期只用于展示，
 * 真正写入的日期由 store 在保存时重新计算，避免跨午夜仍写到昨天。
 */
const store = useMoodStore();

const options = MOOD_KEYS.map((key: MoodKey) => ({
  key,
  emoji: MOOD_EMOJIS[key],
  label: MOOD_LABELS[key],
}));

const todayLabel = computed(() => {
  const entry = store.today;
  return entry ? `${MOOD_EMOJIS[entry.mood]} ${MOOD_LABELS[entry.mood]}` : '还没有记录';
});

/** 保存今日心情 */
async function onSave(): Promise<void> {
  try {
    await store.save();
    toast.success('今日心情已保存');
  } catch {
    toast.error('保存失败，请重试');
  }
}

onMounted(() => {
  void store.load().catch(() => toast.error('加载心情记录失败'));
});
</script>

<template>
  <div class="mood">
    <header class="page-head">
      <div>
        <h1 class="page-title">今日心情</h1>
        <p class="page-sub">{{ formatLocalDate(new Date()) }} · 给今天留一句感受</p>
      </div>
      <span class="today-state">{{ todayLabel }}</span>
    </header>

    <div class="mood-layout">
      <WbCard class="mood-main">
        <template #header>
          <div class="card-head">
            <div class="card-title">记录此刻</div>
            <div class="card-sub">同一天再次保存会覆盖上一次</div>
          </div>
        </template>

        <div class="mood-options" role="group" aria-label="选择今日心情">
          <button
            v-for="option in options"
            :key="option.key"
            class="mood-option"
            :class="{ 'is-active': store.selectedMood === option.key }"
            type="button"
            :aria-pressed="store.selectedMood === option.key"
            @click="store.selectedMood = option.key"
          >
            <span class="emoji">{{ option.emoji }}</span>
            <span>{{ option.label }}</span>
          </button>
        </div>

        <WbTextarea
          v-model="store.note"
          class="note-input"
          :rows="3"
          :maxlength="500"
          aria-label="今日备注"
          placeholder="今天发生了什么？（选填）"
          :resizable="false"
        />

        <div class="actions">
          <WbButton :disabled="store.saving" @click="onSave">
            {{ store.saving ? '保存中…' : '保存今日心情' }}
          </WbButton>
        </div>
      </WbCard>

      <WbCard>
        <template #header>
          <div class="card-head">
            <div class="card-title">最近记录</div>
            <div class="card-sub">最多显示 30 天</div>
          </div>
        </template>

        <p v-if="!store.loading && store.history.length === 0" class="empty">
          还没有心情记录，先从今天开始吧。
        </p>

        <div v-else class="history-list">
          <div v-for="item in store.history" :key="item.id" class="history-item">
            <span class="history-emoji">{{ MOOD_EMOJIS[item.mood] }}</span>
            <div class="history-main">
              <div class="history-date">{{ item.date }} · {{ MOOD_LABELS[item.mood] }}</div>
              <div v-if="item.note" class="history-note">{{ item.note }}</div>
            </div>
          </div>
        </div>
      </WbCard>
    </div>
  </div>
</template>

<style scoped lang="less">
.mood {
  display: flex;
  flex-direction: column;
  gap: @space-4;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-4;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.today-state {
  padding: 6px 12px;
  border-radius: @radius-pill;
  font-size: 13px;
  font-weight: 700;
  color: var(--wb-color-text-2);
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
}

.mood-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: var(--wb-content-gap);
  align-items: start;
}

.mood-main :deep(.wb-card__body) {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card-head {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.card-sub {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.mood-options {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
}

.mood-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;

  padding: 14px 6px;
  border: 1px solid color-mix(in srgb, var(--wb-color-text-3) 20%, transparent);
  border-radius: @radius-md;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  background: transparent;
  cursor: pointer;
  transition:
    background @dur-base ease,
    border-color @dur-base ease;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-primary) 6%, transparent);
  }

  &.is-active {
    color: var(--wb-color-text-1);
    border-color: var(--wb-color-primary);
    background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
  }
}

.emoji {
  font-size: 27px;
  line-height: 1;
}

.note-input {
  width: 100%;
}

.actions {
  display: flex;
  justify-content: flex-end;
}

.empty {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--wb-color-text-3);
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.history-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;

  padding: 9px 10px;
  border-radius: @radius-md;
  background: color-mix(in srgb, var(--wb-color-text-3) 6%, transparent);
}

.history-emoji {
  font-size: 20px;
  line-height: 1.3;
}

.history-main {
  min-width: 0;
}

.history-date {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.history-note {
  margin-top: 3px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--wb-color-text-3);
  overflow-wrap: anywhere;
}

@media (max-width: 900px) {
  .mood-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .mood-options {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
</style>
