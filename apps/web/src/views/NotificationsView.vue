<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { groupNotificationsByDay, notificationTimeLabel } from '@workbench/core';
import {
  NOTIFICATION_GROUP_LABELS,
  NOTIFICATION_TYPE_LABELS,
  type Notification,
} from '@workbench/shared';
import { WbButton, WbEmpty, WbIcon, confirmDialog, toast } from '@workbench/ui';
import { useNotificationStore, type NotificationFilter } from '../stores/notification';

/**
 * 通知中心。
 *
 * ## 分组与时间文案都在 core 里
 *
 * 「今天 / 昨天 / 更早」的切分与「今天显示时刻、更早显示日期」的文案
 * 都由 `@workbench/core` 的纯函数给出（有单测）——
 * 各端各写一遍的话，桌面端会在晚间把通知归错天，
 * 而这类错误只在特定时区与时段出现。
 */

const router = useRouter();
const store = useNotificationStore();

/** 关联实体 → 跳转路由 */
const ROUTE_OF: Record<string, string> = {
  todo: '/todos',
  note: '/notes',
  bookmark: '/bookmarks',
  file: '/files',
};

/** 分组后的列表（core 的纯函数） */
const groups = computed(() => groupNotificationsByDay(store.items));

/** 页签（含条数） */
const tabs = computed<Array<{ key: NotificationFilter; label: string; count: number }>>(() => {
  const byGroup = new Map(store.summary?.groups.map((item) => [item.group, item.total]) ?? []);

  return [
    { key: 'all', label: '全部', count: store.summary?.total ?? 0 },
    { key: 'unread', label: '未读', count: store.unread },
    { key: 'todo', label: NOTIFICATION_GROUP_LABELS.todo, count: byGroup.get('todo') ?? 0 },
    {
      key: 'pomodoro',
      label: NOTIFICATION_GROUP_LABELS.pomodoro,
      count: byGroup.get('pomodoro') ?? 0,
    },
    { key: 'system', label: NOTIFICATION_GROUP_LABELS.system, count: byGroup.get('system') ?? 0 },
  ];
});

/**
 * 点击一条通知：标已读 + 跳转。
 *
 * @param item 通知
 */
async function openItem(item: Notification): Promise<void> {
  if (!item.isRead) {
    // 标已读失败不该挡住跳转：用户的意图是「去看那个任务」
    void store.markRead(item.id).catch(() => undefined);
  }

  const route = item.relatedType ? ROUTE_OF[item.relatedType] : undefined;
  if (route) await router.push(route);
}

/** 全部已读 */
async function onMarkAllRead(): Promise<void> {
  try {
    await store.markAllRead();
    toast.success('已全部标为已读');
  } catch {
    toast.error('操作失败，请重试');
  }
}

/** 清空（不可逆，需二次确认） */
async function onClearAll(): Promise<void> {
  const confirmed = await confirmDialog({
    title: '清空全部通知',
    // 说明「会有什么后果」而不是只说「确定吗」：这里的后果是
    // 「删掉的历史不会回来，但待办提醒会重新产生」—— 后者能让人放心点确认
    description: '清空后无法恢复。待办到期与逾期提醒会在之后重新产生。',
    confirmText: '清空',
    danger: true,
  });
  if (!confirmed) return;

  try {
    await store.clearAll();
    toast.success('已清空');
  } catch {
    toast.error('清空失败，请重试');
  }
}

onMounted(() => void store.refresh());
</script>

<template>
  <div class="noti-view">
    <header class="page-head">
      <div>
        <h1 class="page-title">通知中心</h1>
        <p class="page-sub">待办到期 · 番茄钟 · 系统消息</p>
      </div>

      <div class="page-head__actions">
        <WbButton size="sm" variant="ghost" :disabled="store.unread === 0" @click="onMarkAllRead">
          全部已读
        </WbButton>
        <WbButton
          size="sm"
          variant="ghost"
          :disabled="store.items.length === 0"
          @click="onClearAll"
        >
          清空
        </WbButton>
      </div>
    </header>

    <div class="seg">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        class="seg__item"
        type="button"
        :class="{ 'is-active': store.filter === tab.key }"
        @click="store.setFilter(tab.key)"
      >
        {{ tab.label }}
        <span class="seg__count">{{ tab.count }}</span>
      </button>
    </div>

    <div class="layout">
      <div class="list">
        <template v-for="group in groups" :key="group.key">
          <div class="list__head">
            <span>{{ group.label }}</span>
            <span class="list__count">{{ group.items.length }}</span>
          </div>

          <ul>
            <li
              v-for="item in group.items"
              :key="item.id"
              class="row wb-glass"
              :class="{ 'is-unread': !item.isRead }"
            >
              <button class="row__main" type="button" @click="openItem(item)">
                <span class="row__dot" :class="{ 'is-on': !item.isRead }" />

                <span class="row__text">
                  <span class="row__title">{{ item.title }}</span>
                  <span v-if="item.body" class="row__body">{{ item.body }}</span>
                </span>

                <span class="row__meta">
                  <span class="row__badge">{{ NOTIFICATION_TYPE_LABELS[item.type] }}</span>
                  <span class="row__time">{{ notificationTimeLabel(item.createdAt) }}</span>
                </span>
              </button>

              <button
                class="row__remove"
                type="button"
                :aria-label="`删除通知：${item.title}`"
                @click="store.remove(item.id)"
              >
                <WbIcon name="close" :size="13" />
              </button>
            </li>
          </ul>
        </template>

        <WbEmpty
          v-if="!store.loading && store.items.length === 0"
          title="没有通知"
          description="待办到期、番茄钟完成与系统消息都会出现在这里。"
        />

        <div v-if="store.hasMore" class="list__more">
          <WbButton size="sm" variant="ghost" :disabled="store.loadingMore" @click="store.loadMore">
            {{ store.loadingMore ? '加载中…' : '加载更多' }}
          </WbButton>
        </div>
      </div>

      <aside class="aside">
        <div class="wb-glass overview">
          <div class="overview__title">未读概览</div>
          <div class="overview__sub">近 7 天 · 共 {{ store.summary?.recentTotal ?? 0 }} 条</div>

          <div class="overview__unread">
            <span class="overview__num">{{ store.unread }}</span>
            <span class="overview__unit">条未读</span>
          </div>

          <ul v-if="store.summary?.groups.length" class="overview__groups">
            <li v-for="group in store.summary.groups" :key="group.group">
              <span>{{ NOTIFICATION_GROUP_LABELS[group.group] }}</span>
              <span :class="{ 'is-zero': group.unread === 0 }">{{ group.unread }}</span>
            </li>
          </ul>

          <p v-else class="overview__empty">全部已读</p>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped lang="less">
.noti-view {
  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.page-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: @space-4;
  flex-wrap: wrap;
}

.page-title {
  font-size: @font-h1;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.page-sub {
  margin-top: 3px;
  font-size: 12.5px;
  color: var(--wb-color-text-3);
}

.page-head__actions {
  display: flex;
  gap: @space-2;
}

.seg {
  display: inline-flex;
  gap: 4px;
  align-self: flex-start;
  flex-wrap: wrap;

  padding: 4px;
  border-radius: @radius-pill;

  background: color-mix(in srgb, var(--wb-color-text-3) 9%, transparent);
}

.seg__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  padding: 5px 14px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  .focus-ring();

  &.is-active {
    color: var(--wb-color-on-primary);
    background: var(--wb-gradient);
  }
}

.seg__count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
}

.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--wb-content-gap);
  align-items: start;
}

/* 右侧概览卡在窄屏下沉到列表下方 */
.bp-lg({
  .layout {
    grid-template-columns: minmax(0, 1fr) 236px;
  }
});

.list {
  display: flex;
  flex-direction: column;
  gap: @space-2;
  min-width: 0;
}

.list__head {
  display: flex;
  align-items: center;
  justify-content: space-between;

  margin-top: @space-3;
  padding: 0 2px;

  font-size: 12px;
  color: var(--wb-color-text-3);
}

.list__count {
  font-variant-numeric: tabular-nums;
}

.row {
  display: flex;
  align-items: stretch;
  gap: 2px;

  border-radius: @radius-lg;
  overflow: hidden;

  /* 未读的条目用左侧一道主色边标出来：只靠加粗文字的话，
     在一屏十几条里几乎看不出哪些是新的 */
  border-left: 2px solid transparent;

  &.is-unread {
    border-left-color: var(--wb-color-primary);
  }
}

.row__main {
  display: flex;
  flex: 1;
  align-items: flex-start;
  gap: @space-3;

  min-width: 0;
  padding: 12px 14px;
  text-align: left;
  cursor: pointer;

  .focus-ring();
}

.row__dot {
  flex: none;
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 50%;

  background: transparent;
  transition: background 0.2s ease;

  &.is-on {
    background: var(--wb-color-primary);
  }
}

.row__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;

  min-width: 0;
}

.row__title {
  font-size: 13px;
  color: var(--wb-color-text-1);

  .truncate();
}

.row__body {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--wb-color-text-3);

  /* 正文最多两行：它是补充信息，不该把列表撑成一屏三条 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.row__meta {
  display: flex;
  flex: none;
  flex-direction: column;
  align-items: flex-end;
  gap: 5px;
}

.row__badge {
  padding: 2px 8px;
  border-radius: @radius-pill;

  font-size: 10.5px;
  color: var(--wb-color-text-2);

  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
}

.row__time {
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

.row__remove {
  display: flex;
  align-items: center;
  justify-content: center;

  width: 34px;
  flex: none;

  color: var(--wb-color-text-3);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-danger, var(--wb-color-warning));
    background: color-mix(in srgb, var(--wb-color-warning) 10%, transparent);
  }
}

.list__more {
  display: flex;
  justify-content: center;
  padding: @space-3 0;
}

.aside {
  position: sticky;
  /* 顶栏高度 + 一点余量：滚动列表时概览卡不跟着跑 */
  top: 68px;
}

.overview {
  padding: 16px;
  border-radius: @radius-lg;
}

.overview__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.overview__sub {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

.overview__unread {
  display: flex;
  align-items: baseline;
  gap: 5px;

  margin-top: @space-4;
}

.overview__num {
  font-size: 30px;
  font-weight: 700;
  color: var(--wb-color-primary);
  font-variant-numeric: tabular-nums;
}

.overview__unit {
  font-size: 12px;
  color: var(--wb-color-text-3);
}

.overview__groups {
  margin-top: @space-3;

  li {
    display: flex;
    align-items: baseline;
    justify-content: space-between;

    padding: 6px 0;

    & + li {
      border-top: 1px solid var(--wb-glass-border-soft);
    }

    span:first-child {
      font-size: 12px;
      color: var(--wb-color-text-3);
    }

    span:last-child {
      font-size: 13px;
      color: var(--wb-color-text-1);
      font-variant-numeric: tabular-nums;

      &.is-zero {
        color: var(--wb-color-text-3);
      }
    }
  }
}

.overview__empty {
  margin-top: @space-3;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}
</style>
