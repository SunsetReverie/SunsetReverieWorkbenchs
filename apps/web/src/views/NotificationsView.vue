<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { groupNotificationsByDay, notificationTimeLabel } from '@workbench/core';
import {
  NOTIFICATION_GROUP_LABELS,
  NOTIFICATION_TYPE_LABELS,
  type Notification,
  type NotificationGroup,
} from '@workbench/shared';
import {
  WbButton,
  WbEmpty,
  WbIcon,
  WbSwitch,
  WbTooltip,
  confirmDialog,
  toast,
} from '@workbench/ui';
import {
  NOTIFICATION_ROUTE_OF,
  NOTIFICATION_TYPE_VISUAL,
  type NotificationBadgeTone,
} from '../constants/notification';
import { useNotificationStore, type NotificationFilter } from '../stores/notification';
import { useSettingsStore } from '../stores/settings';

/**
 * 通知中心。
 *
 * ## 分组与时间文案都在 core 里
 *
 * 「今天 / 昨天 / 更早」的切分与「今天显示时刻、更早显示日期」的文案
 * 都由 `@workbench/core` 的纯函数给出（有单测）——
 * 各端各写一遍的话，桌面端会在晚间把通知归错天，
 * 而这类错误只在特定时区与时段出现。
 *
 * ## 右栏的「通知偏好」卡与设置页是同一份数据
 *
 * 开关直接读写 settings store 的 `notify.*` 项（与设置页「通知」分区同 key），
 * 不做本地副本 —— 两处同时可见时不会出现「改了这边那边还是旧值」。
 * 设计稿里的「每日专注摘要」没有对应的真实功能，刻意不放：
 * 一个不生效的开关比少一个开关更伤信任。
 */

const router = useRouter();
const store = useNotificationStore();
const settings = useSettingsStore();

/** 分组 → 徽章色调（图例与徽章共用；色调与渐变的完整定义见 constants/notification.ts） */
const GROUP_TONE: Record<NotificationGroup, NotificationBadgeTone> = {
  todo: 'todo',
  pomodoro: 'pomo',
  system: 'system',
};

/* ==================== 列表 ==================== */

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

  const route = item.relatedType ? NOTIFICATION_ROUTE_OF[item.relatedType] : undefined;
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

/* ==================== 未读概览（彩条 + 图例） ==================== */

/** 概览彩条的分段（按分组未读数比例分配宽度） */
const overviewBars = computed(() =>
  (store.summary?.groups ?? []).map((item) => ({
    group: item.group,
    unread: item.unread,
    tone: GROUP_TONE[item.group],
  })),
);

/** 是否有未读（全 0 时彩条没有意义，显示「全部已读」） */
const hasUnread = computed(() => overviewBars.value.some((item) => item.unread > 0));

/* ==================== 通知偏好（与设置页同 key 读写） ==================== */

/** 读布尔配置（未加载时给默认值，与 shared 契约的 default 一致） */
function boolSetting(
  key: 'notify.todoDue' | 'notify.pomodoroEnd' | 'notify.overdueDigest',
): boolean {
  return (settings.data?.[key] as boolean | undefined) ?? true;
}

/**
 * 写一个开关。
 *
 * @param key 设置项
 * @param value 新值
 */
async function writeSetting(
  key: 'notify.todoDue' | 'notify.pomodoroEnd' | 'notify.overdueDigest',
  value: boolean,
): Promise<void> {
  const done = await settings.setKeys({ [key]: value });
  if (!done) toast.error(`保存失败：${settings.lastError ?? '未知原因'}`);
}

/** 提前提醒的分钟数（待办到期提醒的描述里展示，与设置页联动） */
const aheadMinutes = computed(() => settings.data?.['notify.aheadMinutes'] ?? 30);

/** 浏览器通知权限（unsupported 表示环境没有 Notification API） */
const notifyPermission = ref<NotificationPermission | 'unsupported'>('default');

/** 申请系统通知权限（与设置页同一行为：拒绝过就引导去系统设置） */
async function askNotifyPermission(): Promise<void> {
  if (notifyPermission.value === 'unsupported') return;
  try {
    // 经 globalThis 访问：本文件顶层的 `Notification` 是 shared 的通知实体类型
    notifyPermission.value = await globalThis.Notification.requestPermission();
  } catch {
    // 部分浏览器在 https 之外会直接抛错：按未授权处理即可
    notifyPermission.value = 'denied';
  }
}

/** 前往设置页的通知分区 */
function gotoSettings(): void {
  void router.push('/settings?panel=notify');
}

onMounted(() => {
  void store.refresh();
  // 设置可能还没加载过（直接从路由进入本页）：拉一次，偏好卡才有数据
  if (!settings.loaded) void settings.load();
  if (typeof globalThis.Notification === 'undefined') {
    notifyPermission.value = 'unsupported';
  } else {
    notifyPermission.value = globalThis.Notification.permission;
  }
});
</script>

<template>
  <div class="noti-view">
    <header class="page-head">
      <div>
        <h1 class="page-title">通知中心</h1>
        <p class="page-sub">待办到期 · 番茄钟 · 系统消息</p>
      </div>

      <!--
        设计稿里这两个是 `btn btn-glass`（16px 图标、默认高度），不是 `btn-ghost`：
        ghost 取的就是「透明背景」，放在页头会只剩两个光秃秃的文字。
        图标必须走 `#icon` 插槽 —— 默认插槽的内容被包在 `.wb-button__label` 里，
        而全局 `svg { display: block }` 会让 svg 独占一行（详见清单 §8.9）。
      -->
      <div class="page-head__actions">
        <WbButton variant="glass" :disabled="store.unread === 0" @click="onMarkAllRead">
          <template #icon><WbIcon name="check" :size="16" /></template>
          全部已读
        </WbButton>
        <WbButton variant="glass" :disabled="store.items.length === 0" @click="onClearAll">
          <template #icon><WbIcon name="trash" :size="16" /></template>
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
                <!-- 类型图标：彩色渐变底 + 白色图标（设计稿 ico-tile） -->
                <span
                  class="row__tile"
                  :style="{ background: NOTIFICATION_TYPE_VISUAL[item.type].gradient }"
                  aria-hidden="true"
                >
                  <WbIcon :name="NOTIFICATION_TYPE_VISUAL[item.type].icon" :size="18" />
                </span>

                <span class="row__text">
                  <span class="row__title">{{ item.title }}</span>
                  <span v-if="item.body" class="row__body">{{ item.body }}</span>

                  <span class="row__foot">
                    <span
                      class="row__badge"
                      :class="`is-${NOTIFICATION_TYPE_VISUAL[item.type].tone}`"
                    >
                      {{ NOTIFICATION_TYPE_LABELS[item.type] }}
                    </span>
                    <span class="row__time">{{ notificationTimeLabel(item.createdAt) }}</span>
                  </span>
                </span>
              </button>

              <div class="row__side">
                <WbTooltip :content="item.isRead ? '已读' : '未读'">
                  <span
                    class="row__dot"
                    :class="{ 'is-on': !item.isRead }"
                    role="img"
                    :aria-label="item.isRead ? '已读' : '未读'"
                  />
                </WbTooltip>
                <button
                  class="row__remove"
                  type="button"
                  :aria-label="`删除通知：${item.title}`"
                  @click="store.remove(item.id)"
                >
                  <WbIcon name="close" :size="13" />
                </button>
              </div>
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
        <!-- 未读概览：数字 + 按分组未读数比例的彩条 + 图例（设计稿 notify-bar） -->
        <div class="wb-glass overview">
          <div class="overview__title">未读概览</div>
          <div class="overview__sub">近 7 天 · 共 {{ store.summary?.recentTotal ?? 0 }} 条</div>

          <div class="overview__unread">
            <span class="overview__num">{{ store.unread }}</span>
            <span class="overview__unit">条未读</span>
          </div>

          <template v-if="hasUnread">
            <div class="overview__bar">
              <i
                v-for="item in overviewBars"
                v-show="item.unread > 0"
                :key="item.group"
                :class="`is-${item.tone}`"
                :style="{ flex: item.unread }"
              />
            </div>

            <ul class="overview__legend">
              <li v-for="item in overviewBars" :key="item.group">
                <i :class="`is-${item.tone}`" />
                <span>{{ NOTIFICATION_GROUP_LABELS[item.group] }}</span>
                <span class="overview__legend-num">{{ item.unread }}</span>
              </li>
            </ul>
          </template>

          <p v-else class="overview__empty">全部已读</p>
        </div>

        <!--
          通知偏好：与设置页「通知」分区读写同一批 key（见 script 顶部说明）。
          设计稿的「每日专注摘要」没有真实功能支撑，不放假开关。
        -->
        <div class="wb-glass pref">
          <div class="pref__head">
            <div>
              <div class="pref__title">通知偏好</div>
              <div class="pref__sub">与设置页「通知」分区同步</div>
            </div>
            <button class="pref__more" type="button" @click="gotoSettings">前往设置 →</button>
          </div>

          <div class="pref__row">
            <div>
              <div class="pref__label">待办到期提醒</div>
              <div class="pref__desc">截止前 {{ aheadMinutes }} 分钟提醒</div>
            </div>
            <WbSwitch
              :model-value="boolSetting('notify.todoDue')"
              @update:model-value="writeSetting('notify.todoDue', $event)"
            />
          </div>

          <div class="pref__row">
            <div>
              <div class="pref__label">番茄钟结束提醒</div>
              <div class="pref__desc">专注或休息结束时通知你</div>
            </div>
            <WbSwitch
              :model-value="boolSetting('notify.pomodoroEnd')"
              @update:model-value="writeSetting('notify.pomodoroEnd', $event)"
            />
          </div>

          <div class="pref__row">
            <div>
              <div class="pref__label">逾期催办</div>
              <div class="pref__desc">每天早上汇总已逾期任务</div>
            </div>
            <WbSwitch
              :model-value="boolSetting('notify.overdueDigest')"
              @update:model-value="writeSetting('notify.overdueDigest', $event)"
            />
          </div>

          <div class="pref__row">
            <div>
              <div class="pref__label">系统通知通道</div>
              <div class="pref__desc">
                {{
                  notifyPermission === 'granted'
                    ? '浏览器已授权 · 桌面端原生通知'
                    : notifyPermission === 'denied'
                      ? '已被拒绝，需在系统设置中开启'
                      : notifyPermission === 'unsupported'
                        ? '当前环境不支持系统通知'
                        : '尚未授权，收不到桌面通知'
                }}
              </div>
            </div>

            <span v-if="notifyPermission === 'granted'" class="pref__state is-ok">已启用</span>
            <span
              v-else-if="notifyPermission === 'denied' || notifyPermission === 'unsupported'"
              class="pref__state is-off"
              >{{ notifyPermission === 'denied' ? '已拒绝' : '不可用' }}</span
            >
            <WbButton v-else size="sm" variant="glass" @click="askNotifyPermission">
              申请权限
            </WbButton>
          </div>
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
  /* 12 列栅格对齐设计稿（列表 span-8 + 右栏 span-4 ≈ 1/3 宽，随容器等比伸缩）。
     236px 是「左侧导航」的宽度 token（--sidebar-w），之前误用在这里导致右栏过窄 */
  grid-template-columns: repeat(12, minmax(0, 1fr));
  gap: var(--wb-content-gap);
  align-items: start;
}

/* 窄屏两块各占满一行，右栏下沉到列表下方 */
.list,
.aside {
  grid-column: span 12;
}

/* 用项目断点 mixin（lg = 1024）恢复 8+4，与数据看板/文件页同一套写法 */
.bp-lg({
  .list {
    grid-column: span 8;
  }
  .aside {
    grid-column: span 4;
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

/* 分组内的条目列表：设计稿 notify-item 有 10px 间距 */
.list ul {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.list__count {
  font-variant-numeric: tabular-nums;
}

.row {
  position: relative;
  display: flex;
  align-items: stretch;

  border-radius: @radius-lg;
  overflow: hidden;
}

.row__main {
  display: flex;
  flex: 1;
  align-items: flex-start;
  gap: @space-3;

  min-width: 0;
  padding: 14px;
  text-align: left;
  cursor: pointer;

  .focus-ring();
}

/* 类型图标：彩色渐变圆角方块 + 白色线性图标（设计稿 ico-tile） */
.row__tile {
  display: flex;
  align-items: center;
  justify-content: center;

  flex: none;
  width: 40px;
  height: 40px;
  border-radius: @radius-md;

  color: #fff;
  /* 轻投影让图标从玻璃卡上「浮」出来，与设计稿一致 */
  box-shadow: 0 4px 10px color-mix(in srgb, var(--wb-color-text-1) 10%, transparent);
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
  font-weight: 500;
  color: var(--wb-color-text-1);

  /* 给右上角的未读点留出位置，避免长标题顶到点下面 */
  padding-right: 16px;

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

/* 徽章 + 时间在内容下方横排（设计稿 notify-foot），不再竖在行右侧 */
.row__foot {
  display: flex;
  align-items: center;
  gap: @space-3;

  margin-top: 3px;
}

.row__badge {
  padding: 2px 8px;
  border-radius: @radius-pill;
  border: 1px solid transparent;

  font-size: 10.5px;

  &.is-todo {
    color: #e2880f;
    background: rgba(247, 169, 74, 0.14);
    border-color: rgba(247, 169, 74, 0.3);
  }

  &.is-pomo {
    color: #ec4899;
    background: rgba(236, 72, 153, 0.12);
    border-color: rgba(236, 72, 153, 0.25);
  }

  &.is-system {
    color: #0da678;
    background: rgba(15, 185, 129, 0.12);
    border-color: rgba(15, 185, 129, 0.25);
  }
}

/* 暗色下把徽章字色提亮（与设计稿 [data-theme='dark'] 的 tag 覆盖一致） */
:global([data-theme='dark']) .row__badge.is-todo {
  color: #ffc06e;
}

:global([data-theme='dark']) .row__badge.is-pomo {
  color: #f47fb9;
}

:global([data-theme='dark']) .row__badge.is-system {
  color: #3ed6a7;
}

.row__time {
  font-size: 11px;
  color: var(--wb-color-text-3);
  font-variant-numeric: tabular-nums;
}

/* 右侧竖排：未读点在上、删除在下 */
.row__side {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: @space-2;

  flex: none;
  padding: 14px 10px 8px 0;
}

.row__dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;

  /* 已读也显示灰点（设计稿如此）：让「这里有个状态位」的位置稳定不跳动 */
  background: color-mix(in srgb, var(--wb-color-text-3) 35%, transparent);

  &.is-on {
    background: var(--wb-gradient);
    /* 发光：未读点要在一屏十几条里被一眼扫到 */
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--wb-color-primary) 18%, transparent);
  }
}

.row__remove {
  display: flex;
  align-items: center;
  justify-content: center;

  width: 26px;
  height: 26px;
  flex: none;

  color: var(--wb-color-text-3);
  cursor: pointer;
  border-radius: @radius-sm;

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

  display: flex;
  flex-direction: column;
  gap: var(--wb-content-gap);
}

.overview,
.pref {
  padding: 16px;
  border-radius: @radius-lg;
}

.overview__title,
.pref__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.overview__sub,
.pref__sub {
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

/* 未读彩条：分段宽度 = 各分组未读数比例（设计稿 notify-bar） */
.overview__bar {
  display: flex;
  gap: 6px;
  height: 9px;

  margin-top: @space-4;

  i {
    border-radius: @radius-pill;

    &.is-todo {
      background: linear-gradient(135deg, #7b8cff, #5b6cff);
    }

    &.is-pomo {
      background: linear-gradient(135deg, #ff7a6b, #f4567a);
    }

    &.is-system {
      background: linear-gradient(135deg, #fbbf24, #f59e0b);
    }
  }
}

.overview__legend {
  margin-top: @space-3;

  li {
    display: flex;
    align-items: center;
    gap: 6px;

    padding: 5px 0;

    & + li {
      border-top: 1px solid var(--wb-glass-border-soft);
    }

    i {
      flex: none;
      width: 8px;
      height: 8px;
      border-radius: 3px;

      &.is-todo {
        background: linear-gradient(135deg, #7b8cff, #5b6cff);
      }

      &.is-pomo {
        background: linear-gradient(135deg, #ff7a6b, #f4567a);
      }

      &.is-system {
        background: linear-gradient(135deg, #fbbf24, #f59e0b);
      }
    }

    span {
      font-size: 11.5px;
      color: var(--wb-color-text-3);
    }
  }
}

.overview__legend-num {
  margin-left: auto;
  color: var(--wb-color-text-1) !important;
  font-variant-numeric: tabular-nums;
}

.overview__empty {
  margin-top: @space-3;
  font-size: 11.5px;
  color: var(--wb-color-text-3);
}

/* ---- 通知偏好卡 ---- */

.pref__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: @space-2;
}

.pref__more {
  flex: none;

  font-size: 11px;
  color: var(--wb-color-text-3);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-primary);
  }
}

.pref__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;

  padding: 10px 0;

  & + .pref__row {
    border-top: 1px solid var(--wb-glass-border-soft);
  }
}

.pref__label {
  font-size: 12.5px;
  color: var(--wb-color-text-1);
}

.pref__desc {
  margin-top: 2px;
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* 通道状态徽章：绿=已启用、灰红=不可用 */
.pref__state {
  flex: none;
  padding: 3px 10px;
  border-radius: @radius-pill;

  font-size: 10.5px;

  &.is-ok {
    color: #0da678;
    background: rgba(15, 185, 129, 0.12);
  }

  &.is-off {
    color: var(--wb-color-text-3);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

:global([data-theme='dark']) .pref__state.is-ok {
  color: #3ed6a7;
}
</style>
