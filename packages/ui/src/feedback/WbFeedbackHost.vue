<script setup lang="ts">
import { computed } from 'vue';
import type { IconName } from '../icons/icons';
import WbIcon from '../components/icon/WbIcon.vue';
import WbModal from '../components/modal/WbModal.vue';
import {
  activeConfirm,
  notifications,
  toasts,
  type FeedbackType,
  type NotificationItem,
} from './queue';
import { dismissToast } from './toast';
import { dismissNotification } from './notification';

defineOptions({ name: 'WbFeedbackHost' });

/**
 * 命令式反馈的渲染宿主。
 *
 * **必须在 `App.vue` 里挂一次**。忘了挂不会报错，所有 toast / notification /
 * confirmDialog 都会静默消失 —— 调用方看起来完全成功，界面毫无反应。
 * 这是本项目最容易漏掉的一次性配置。
 *
 * 之所以集中在一个宿主里渲染三类反馈：
 * 它们共用同一套 z-index 与动画约定，分散成三个宿主只会让层级关系变得难以追踪。
 */

/** 类型 → 图标 */
const TYPE_ICON: Record<FeedbackType, IconName> = {
  info: 'info',
  success: 'check-circle',
  warning: 'alert',
  error: 'x-circle',
  loading: 'timer',
};

/** 通知的四个位置 */
const POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'] as const;

/** 按位置分组的通知 */
const groupedNotifications = computed(() => {
  const groups: Record<string, NotificationItem[]> = {};
  for (const position of POSITIONS) {
    groups[position] = notifications.filter((item) => item.position === position);
  }
  return groups;
});

/** 确认框是否可见 */
const confirmVisible = computed(() => activeConfirm.value !== null);

/**
 * 确认框的显示状态变化。
 *
 * 用户按 Esc 或点遮罩关闭时走这里 —— 必须以 `false` 结束 Promise，
 * 否则 `await confirmDialog()` 永远不返回。
 *
 * @param visible 新的可见性
 */
function onConfirmVisibleChange(visible: boolean): void {
  if (!visible) answerConfirm(false);
}

/**
 * 回答确认框并收起。
 *
 * @param value 用户的选择
 */
function answerConfirm(value: boolean): void {
  const current = activeConfirm.value;
  if (!current) return;
  activeConfirm.value = null;
  current.resolve(value);
}

/**
 * 点击通知上的操作按钮。
 *
 * 顺序：先关通知再执行回调 —— 反过来的话，回调里若弹出确认框，
 * 会出现「通知还悬在确认框上面」的层级错乱。
 *
 * @param id 通知 id
 * @param handler 回调
 */
function runAction(id: number, handler: () => void): void {
  dismissNotification(id);
  handler();
}
</script>

<template>
  <!-- 轻提示：底部居中，与设计稿 .toast-wrap 一致 -->
  <!-- aria-live 让读屏软件播报新提示；缺了它这些反馈对读屏用户等于不存在 -->
  <div class="wb-toast-wrap" role="status" aria-live="polite">
    <TransitionGroup name="wb-toast">
      <div v-for="item in toasts" :key="item.id" class="wb-toast wb-glass">
        <span class="wb-toast__icon" :class="`wb-toast__icon--${item.type}`">
          <svg
            v-if="item.type === 'loading'"
            class="wb-toast__spinner"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              opacity=".25"
            />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              stroke-linecap="round"
            />
          </svg>
          <WbIcon v-else :name="TYPE_ICON[item.type]" :size="16" />
        </span>

        <span class="wb-toast__text">{{ item.message }}</span>

        <button
          v-if="item.duration === 0"
          class="wb-toast__close"
          type="button"
          aria-label="关闭提示"
          @click="dismissToast(item.id)"
        >
          <WbIcon name="close" :size="12" :stroke-width="2.4" />
        </button>
      </div>
    </TransitionGroup>
  </div>

  <!-- 通知：四角可放，按位置分组渲染 -->
  <div
    v-for="position in POSITIONS"
    :key="position"
    class="wb-notification-area"
    :class="`wb-notification-area--${position}`"
    aria-live="polite"
  >
    <TransitionGroup name="wb-notification">
      <div
        v-for="item in groupedNotifications[position]"
        :key="item.id"
        class="wb-notification wb-glass"
      >
        <span class="wb-notification__icon" :class="`wb-toast__icon--${item.type}`">
          <WbIcon :name="TYPE_ICON[item.type]" :size="17" />
        </span>

        <div class="wb-notification__body">
          <div class="wb-notification__title">{{ item.title }}</div>
          <div v-if="item.description" class="wb-notification__desc">{{ item.description }}</div>

          <div v-if="item.actions.length" class="wb-notification__actions">
            <button
              v-for="action in item.actions"
              :key="action.label"
              class="wb-notification__btn"
              :class="{ 'wb-notification__btn--primary': action.primary }"
              type="button"
              @click="runAction(item.id, action.handler)"
            >
              {{ action.label }}
            </button>
          </div>
        </div>

        <button
          class="wb-notification__close"
          type="button"
          aria-label="关闭通知"
          @click="dismissNotification(item.id)"
        >
          <WbIcon name="close" :size="13" />
        </button>
      </div>
    </TransitionGroup>
  </div>

  <!--
    确认框：复用 WbModal，直接获得焦点陷阱、滚动锁与 Esc 处理。
    额外的 class 用来把它抬到普通模态之上（见下方样式与 tokens.less 的 @z-confirm）。
  -->
  <WbModal
    class="wb-confirm-modal"
    :model-value="confirmVisible"
    :title="activeConfirm?.title"
    size="sm"
    :show-close="false"
    @update:model-value="onConfirmVisibleChange"
  >
    <p class="wb-confirm__desc">{{ activeConfirm?.description }}</p>

    <template #footer>
      <button class="wb-confirm__btn" type="button" @click="answerConfirm(false)">
        {{ activeConfirm?.cancelText }}
      </button>
      <button
        class="wb-confirm__btn"
        :class="activeConfirm?.danger ? 'wb-confirm__btn--danger' : 'wb-confirm__btn--primary'"
        type="button"
        @click="answerConfirm(true)"
      >
        {{ activeConfirm?.confirmText }}
      </button>
    </template>
  </WbModal>
</template>

<style scoped lang="less">
/* ============ 轻提示 ============ */
.wb-toast-wrap {
  position: fixed;
  bottom: @space-7;
  left: 50%;
  z-index: @z-toast;
  transform: translateX(-50%);

  display: flex;
  flex-direction: column;
  align-items: center;
  gap: @space-2;

  /* 容器不能拦截鼠标，否则底部区域的可点元素会被这层「空气」挡住 */
  pointer-events: none;
  width: max-content;
  max-width: calc(100vw - @space-6);
}

.wb-toast {
  /* 提示用「强玻璃」：它浮在内容之上，文字必须清晰可读 */
  .glass(strong);

  display: flex;
  align-items: center;
  gap: @space-2;

  padding: 9px 12px;
  border-radius: @radius-md;

  font-size: 13px;
  color: var(--wb-color-text-1);

  /* 单个提示恢复鼠标事件（关闭按钮需要可点） */
  pointer-events: auto;
}

.wb-toast__icon {
  display: grid;
  place-items: center;
  flex: none;
  color: var(--wb-color-primary);
}

.wb-toast__icon--success {
  color: var(--wb-color-success);
}
.wb-toast__icon--warning {
  color: var(--wb-color-warning);
}
.wb-toast__icon--error {
  color: var(--wb-color-danger);
}
.wb-toast__icon--info {
  color: var(--wb-color-primary);
}

.wb-toast__spinner {
  width: 16px;
  height: 16px;
  animation: wb-feedback-spin 0.8s linear infinite;
}

.wb-toast__text {
  max-width: 42ch;
  line-height: 1.5;
}

.wb-toast__close {
  display: grid;
  place-items: center;
  flex: none;
  width: 18px;
  height: 18px;
  margin-left: 2px;
  border-radius: 50%;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* ============ 通知 ============ */
.wb-notification-area {
  position: fixed;
  z-index: @z-toast;

  display: flex;
  flex-direction: column;
  gap: @space-2;

  width: 320px;
  max-width: calc(100vw - @space-6);

  pointer-events: none;
}

.wb-notification-area--top-right {
  top: @space-5;
  right: @space-5;
}
.wb-notification-area--top-left {
  top: @space-5;
  left: @space-5;
}
.wb-notification-area--bottom-right {
  bottom: @space-5;
  right: @space-5;
  flex-direction: column-reverse;
}
.wb-notification-area--bottom-left {
  bottom: @space-5;
  left: @space-5;
  flex-direction: column-reverse;
}

.wb-notification {
  .glass(strong);

  position: relative;
  display: flex;
  gap: @space-3;

  padding: @space-4 @space-6 @space-4 @space-4;
  border-radius: var(--wb-radius-lg);

  /* 通知上有按钮，必须可点 */
  pointer-events: auto;
}

.wb-notification__icon {
  flex: none;
  margin-top: 2px;
  color: var(--wb-color-primary);
}

.wb-notification__body {
  flex: 1;
  min-width: 0;
}

.wb-notification__title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--wb-color-text-1);
}

.wb-notification__desc {
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--wb-color-text-2);
}

.wb-notification__actions {
  display: flex;
  gap: @space-2;
  margin-top: @space-3;
}

.wb-notification__btn {
  height: 30px;
  padding: 0 12px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);

  transition: color @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.wb-notification__btn--primary {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);

  &:hover {
    color: var(--wb-color-on-primary);
  }
}

.wb-notification__close {
  position: absolute;
  top: 10px;
  right: 10px;

  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  color: var(--wb-color-text-3);

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

/* ============ 确认框 ============ */
.wb-confirm__desc {
  margin: 0;
  line-height: 1.7;
}

.wb-confirm__btn {
  height: 38px;
  padding: 0 18px;
  border-radius: 14px;

  font-size: 13.5px;
  font-weight: 600;
  color: var(--wb-color-text-2);

  transition:
    color @dur-fast @ease-out,
    filter @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
}

.wb-confirm__btn--primary {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
  box-shadow: var(--wb-shadow-btn);

  &:hover {
    color: var(--wb-color-on-primary);
    filter: brightness(1.08);
  }
}

.wb-confirm__btn--danger {
  color: var(--wb-color-on-primary);
  background: var(--wb-color-danger);

  &:hover {
    color: var(--wb-color-on-primary);
    filter: brightness(1.06);
  }
}

/* ============ 过渡 ============ */
.wb-toast-enter-active,
.wb-toast-leave-active {
  transition:
    opacity @dur-base @ease-out,
    transform @dur-base @ease-out;
}
.wb-toast-enter-from,
.wb-toast-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.97);
}

.wb-notification-enter-active,
.wb-notification-leave-active {
  transition:
    opacity @dur-base @ease-out,
    transform @dur-base @ease-out;
}
.wb-notification-enter-from,
.wb-notification-leave-to {
  opacity: 0;
  transform: translateX(16px);
}

@keyframes wb-feedback-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 手机档：通知占满宽度，底部提示避开安全区 */
.only-bp(xs, {
  .wb-notification-area {
    left: @space-3;
    right: @space-3;
    width: auto;
  }

  .wb-toast-wrap {
    bottom: calc(@space-5 + env(safe-area-inset-bottom, 0px));
    width: calc(100vw - @space-5);
  }

  .wb-toast {
    width: 100%;
  }
});
</style>
