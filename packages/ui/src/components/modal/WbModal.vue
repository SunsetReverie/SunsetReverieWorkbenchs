<script setup lang="ts">
import { onBeforeUnmount, ref, toRef, watch } from 'vue';
import type { MaterialLevel } from '@workbench/shared';
import { useFocusTrap } from '../../composables/useFocusTrap';
import { useScrollLock } from '../../composables/useScrollLock';
import WbIcon from '../icon/WbIcon.vue';
import WbIconButton from '../button/WbIconButton.vue';

/*
 * `inheritAttrs: false` + 把 `$attrs` 绑到真正的浮层元素上。
 *
 * 本组件的根是 `<Teleport>`，而 Vue 的属性透传需要一个**元素**作为根 ——
 * 根是 Teleport 时，传进来的 `class` 会被静默丢掉（不报错、也不出现在 DOM 里）。
 * 表现是「给 WbModal 写 class 完全没反应」，而使用者会以为自己写错了选择器。
 *
 * 关掉自动透传、手动绑到 `.wb-modal` 上之后，`class` / `style` / 事件监听
 * 都会落到那个真正可见的元素上。确认框正是靠这个把自己的层级抬到模态之上。
 */
defineOptions({ name: 'WbModal', inheritAttrs: false });

interface Props {
  /** 双向绑定的显示状态 */
  modelValue?: boolean;
  /** 标题（也可用 header 插槽完全自定义） */
  title?: string;
  /** 尺寸 */
  size?: 'sm' | 'md' | 'lg';
  /** 材质档位；弹窗默认用「强玻璃」以免内容被背景干扰 */
  material?: MaterialLevel;
  /** 点击遮罩是否关闭 */
  maskClosable?: boolean;
  /** 按 Esc 是否关闭 */
  escClosable?: boolean;
  /** 是否显示右上角关闭按钮 */
  showClose?: boolean;
  /** 关闭前拦截：返回 false 可阻止关闭（用于「有未保存内容」的场景） */
  beforeClose?: () => boolean | Promise<boolean>;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  title: '',
  size: 'md',
  material: 'strong',
  maskClosable: true,
  escClosable: true,
  showClose: true,
});

const emit = defineEmits<{
  /** 显示状态变化 */
  'update:modelValue': [value: boolean];
  /** 已关闭 */
  close: [];
  /** 点击确定（仅表示点击了按钮，业务逻辑由调用方处理） */
  confirm: [];
  /** 点击取消 */
  cancel: [];
}>();

const dialogRef = ref<HTMLElement | null>(null);

/** 是否正在处理关闭（拦截函数可能是异步的，防止重复触发） */
const closing = ref(false);

/** 显示状态的可写引用（供 composable 消费，避免把 props 包成假 ref） */
const visible = toRef(props, 'modelValue');

// 遮罩打开时锁住 body 滚动。用引用计数实现，多层弹窗叠加不会互相解锁。
useScrollLock(visible);

// 焦点陷阱：Tab 循环限制在弹窗内，关闭后把焦点还给触发元素
useFocusTrap(dialogRef, visible);

/**
 * 请求关闭。
 *
 * 走 beforeClose 拦截是必要的：表单弹窗直接关掉会静默丢失用户输入，
 * 而这类问题用户只会觉得「我填的东西没了」。
 */
async function requestClose(): Promise<void> {
  if (closing.value) return;
  closing.value = true;
  try {
    if (props.beforeClose) {
      const allowed = await props.beforeClose();
      if (!allowed) return;
    }
    emit('update:modelValue', false);
    emit('close');
  } finally {
    closing.value = false;
  }
}

/** 点击取消按钮 */
function onCancel(): void {
  emit('cancel');
  void requestClose();
}

/**
 * 按 Esc 关闭。
 *
 * 监听挂在 window 上而不是弹窗元素上：焦点可能因为某些操作短暂离开弹窗，
 * 挂在元素上会漏掉这时按下的 Esc。
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.escClosable) {
    event.stopPropagation();
    void requestClose();
  }
}

watch(
  () => props.modelValue,
  (visible) => {
    if (visible) window.addEventListener('keydown', onKeydown);
    else window.removeEventListener('keydown', onKeydown);
  },
  { immediate: true },
);

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <Teleport to="body">
    <Transition name="wb-modal">
      <div
        v-if="modelValue"
        v-bind="$attrs"
        class="wb-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="title || undefined"
      >
        <!-- 遮罩：点击自身才关闭（点内部内容不应关闭） -->
        <div class="wb-modal__mask" @click.self="maskClosable && requestClose()" />

        <div
          ref="dialogRef"
          class="wb-modal__panel wb-glass"
          :class="[`wb-modal__panel--${size}`, `wb-modal__panel--${material}`]"
        >
          <header v-if="title || $slots.header || showClose" class="wb-modal__header">
            <slot name="header">
              <h2 class="wb-modal__title">{{ title }}</h2>
            </slot>
            <WbIconButton
              v-if="showClose"
              icon="close"
              label="关闭"
              size="sm"
              :tooltip-on-focus="false"
              @click="requestClose"
            />
          </header>

          <div class="wb-modal__body">
            <slot />
          </div>

          <footer v-if="$slots.footer" class="wb-modal__footer">
            <slot name="footer" :close="requestClose" :cancel="onCancel" />
          </footer>

          <!-- 无 footer 插槽时给一个默认按钮组，避免每个弹窗都手写一遍 -->
          <footer v-else-if="$slots.default" class="wb-modal__footer">
            <button class="wb-modal__btn" type="button" @click="onCancel">取消</button>
            <button
              class="wb-modal__btn wb-modal__btn--primary"
              type="button"
              @click="emit('confirm')"
            >
              <WbIcon name="check" :size="15" />
              确定
            </button>
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="less">
.wb-modal {
  position: fixed;
  inset: 0;
  z-index: @z-modal;

  display: grid;
  place-items: center;
  padding: @space-4;
}

.wb-modal__mask {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--wb-color-text-1) 34%, transparent);
  backdrop-filter: blur(3px);
}

.wb-modal__panel {
  position: relative;
  z-index: @z-base;

  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: calc(100vh - @space-7);
  overflow: hidden;
}

/* 尺寸取自设计稿的弹窗宽度档位 */
.wb-modal__panel--sm {
  max-width: 380px;
}
.wb-modal__panel--md {
  max-width: 480px;
}
.wb-modal__panel--lg {
  max-width: 680px;
}

/* 材质档位：strong 是默认（见上），这里只覆盖其它档 */
.wb-modal__panel--standard {
  .glass(standard);
}
.wb-modal__panel--light {
  .glass(light);
}

.wb-modal__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  padding: @space-4 @space-4 @space-2;
}

.wb-modal__title {
  font-size: @font-h2;
  font-weight: 700;
}

.wb-modal__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: @space-2 @space-4 @space-4;

  font-size: 13.5px;
  color: var(--wb-color-text-2);
}

.wb-modal__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: @space-2;
  padding: @space-3 @space-4 @space-4;
  border-top: 1px solid var(--wb-glass-border-soft);
}

.wb-modal__btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;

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

.wb-modal__btn--primary {
  color: var(--wb-color-on-primary);
  background: var(--wb-gradient);
  box-shadow: var(--wb-shadow-btn);

  &:hover {
    filter: brightness(1.08);
    color: var(--wb-color-on-primary);
  }
}

/* ---- 过渡：遮罩淡入 + 面板轻微上浮 ---- */
.wb-modal-enter-active,
.wb-modal-leave-active {
  transition: opacity @dur-base @ease-out;

  .wb-modal__panel {
    transition: transform @dur-base @ease-out;
  }
}

.wb-modal-enter-from,
.wb-modal-leave-to {
  opacity: 0;

  .wb-modal__panel {
    transform: translateY(12px) scale(0.98);
  }
}

/* 触控档：底部弹层更贴合手机习惯，按钮也要够大 */
.only-bp(xs, {
  .wb-modal {
    align-items: flex-end;
    padding: 0;
  }

  .wb-modal__panel {
    max-width: 100%;
    max-height: 88vh;
    border-radius: var(--wb-radius-xl) var(--wb-radius-xl) 0 0;
  }

  .wb-modal__btn {
    min-height: @touch-target-min;
  }
});
</style>
