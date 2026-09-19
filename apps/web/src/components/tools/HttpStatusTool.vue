<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  HTTP_STATUS_CATEGORY_LABEL,
  httpStatusCategoryOf,
  searchHttpStatus,
  type HttpStatusCategory,
} from '@workbench/core';
import { WbEmpty } from '@workbench/ui';
import ToolPanel from './ToolPanel.vue';

/**
 * HTTP 状态码速查。
 *
 * 按分类分组而不是平铺一张长表：排查时人记得的是「4 打头」
 * （自己的请求写错了）还是「5 打头」（服务端的锅），分组正好是这个心智模型。
 *
 * 检索与数据都在 `@workbench/core`，这里只负责展示。
 */

const keyword = ref('');

/** 分组顺序（与「谁的问题」的心智一致） */
const ORDER: readonly HttpStatusCategory[] = ['info', 'success', 'redirect', 'client', 'server'];

/** 组标题的百位前缀 */
const PREFIX: Record<HttpStatusCategory, string> = {
  info: '1xx',
  success: '2xx',
  redirect: '3xx',
  client: '4xx',
  server: '5xx',
};

/** 命中结果按分类分组，空组不显示 */
const groups = computed(() => {
  const hits = searchHttpStatus(keyword.value);

  return ORDER.map((category) => ({
    category,
    label: HTTP_STATUS_CATEGORY_LABEL[category],
    items: hits.filter((entry) => httpStatusCategoryOf(entry.code) === category),
  })).filter((group) => group.items.length > 0);
});

/** 总命中数（搜索框下方的计数） */
const total = computed(() => groups.value.reduce((sum, group) => sum + group.items.length, 0));
</script>

<template>
  <ToolPanel title="HTTP 状态码速查" desc="语义 · 常见成因与排查方向" icon="info">
    <div class="status__bar">
      <input
        v-model="keyword"
        class="status__search"
        type="search"
        placeholder="搜索状态码 / 名称 / 现象，如 502、not found、限流"
        aria-label="搜索状态码"
      />
      <span class="status__count">{{ total }} 条</span>
    </div>

    <div v-if="groups.length" class="status__list">
      <section v-for="group in groups" :key="group.category" class="status__group">
        <h3 class="status__group-title">
          {{ PREFIX[group.category] }}
          <span>{{ group.label }}</span>
        </h3>

        <ul>
          <li v-for="item in group.items" :key="item.code" class="status__row">
            <span class="status__code" :class="`is-${group.category}`">{{ item.code }}</span>
            <div class="status__text">
              <div class="status__name">{{ item.name }}</div>
              <div class="status__sum">{{ item.summary }}</div>
            </div>
          </li>
        </ul>
      </section>
    </div>

    <WbEmpty
      v-else
      icon="search"
      title="没有匹配的状态码"
      description="试试只输入数字（404），或换个现象描述。"
    />
  </ToolPanel>
</template>

<style scoped lang="less">
.status__bar {
  display: flex;
  align-items: center;
  gap: @space-3;
  margin-bottom: @space-3;
}

.status__search {
  .glassy-field(@radius-pill);

  flex: 1;
  min-width: 0;
  padding: 7px 13px;
  font-family: inherit;

  .focus-ring();
}

.status__count {
  flex: none;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.status__list {
  display: flex;
  flex-direction: column;
  gap: @space-3;

  max-height: 460px;
  overflow: auto;
}

.status__group-title {
  display: flex;
  align-items: baseline;
  gap: 7px;

  margin-bottom: 6px;

  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.4px;
  color: var(--wb-color-text-3);

  span {
    font-weight: 400;
  }
}

.status__row {
  display: flex;
  align-items: flex-start;
  gap: 11px;

  padding: 8px 11px;
  border-radius: @radius-sm;

  & + .status__row {
    margin-top: 4px;
  }

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 7%, transparent);
  }
}

/* 码值徽章：分类配色（绿=成功、蓝=重定向、橙=客户端、红=服务端） */
.status__code {
  flex: none;
  width: 44px;
  padding: 2px 0;
  border-radius: 8px;

  font-size: 12px;
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;

  &.is-info {
    color: var(--wb-color-text-2);
    background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
  }
  &.is-success {
    color: var(--wb-color-success);
    background: color-mix(in srgb, var(--wb-color-success) 15%, transparent);
  }
  &.is-redirect {
    color: var(--wb-color-primary);
    background: color-mix(in srgb, var(--wb-color-primary) 15%, transparent);
  }
  &.is-client {
    color: var(--wb-color-warning);
    background: color-mix(in srgb, var(--wb-color-warning) 18%, transparent);
  }
  &.is-server {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 15%, transparent);
  }
}

.status__text {
  min-width: 0;
}

.status__name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.status__sum {
  margin-top: 2px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);
}
</style>
