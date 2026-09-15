<script setup lang="ts">
import { onBeforeUnmount, ref, toRef, watch } from 'vue';
import type { MaterialLevel } from '@workbench/shared';
import { useFocusTrap } from '../../composables/useFocusTrap';
import { useScrollLock } from '../../composables/useScrollLock';
import WbIconButton from '../button/WbIconButton.vue';

defineOptions({ name: 'WbDrawer' });

interface Props {
  /** 双向绑定的显示状态 */
  modelValue?: boolean;
  /** 标题 */
  title?: string;
  /** 从哪一侧滑出 */
  side?: 'left' | 'right';
  /** 宽度 */
  width?: number | string;
  /** 材质档位 */
  material?: MaterialLevel;
  /** 点击遮罩是否关闭 */
  maskClosable?: boolean;
  /** 按 Esc 是否关闭 */
  escClosable?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: false,
  title: '',
  // 侧栏在手机档从左侧滑出，因此默认 left；桌面端若做「详情抽屉」通常传 right
  side: 'left',
  width: 300,
  material: 'strong',
  maskClosable: true,
  escClosable: true,
});

const emit = defineEmits<{
  /** 显示状态变化 */
  'update:modelValue': [value: boolean];
  /** 已关闭 */
  close: [];
}>();

const panelRef = ref<HTMLElement | null>(null);
const visible = toRef(props, 'modelValue');

useScrollLock(visible);
useFocusTrap(panelRef, visible);

/** 面板宽度样式 */
const panelStyle = ref<Record<string, string>>({});

watch(
  () => props.width,
  (value) => {
    panelStyle.value = typeof value === 'number' ? { width: `${value}px` } : { width: value };
  },
  { immediate: true },
);

/** 请求关闭 */
function requestClose(): void {
  emit('update:modelValue', false);
  emit('close');
}

/**
 * 按 Esc 关闭。
 * @param event 键盘事件
 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.escClosable) {
    event.stopPropagation();
    requestClose();
  }
}

watch(
  visible,
  (open) => {
    if (open) window.addEventListener('keydown', onKeydown);
    else window.removeEventListener('keydown', onKeydown);
  },
  { immediate: true },
);

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));

/** 供父组件调用（例如从菜单里打开） */
defineExpose({ close: requestClose });
</script>

<template>
  <Teleport to="body">
    <Transition :name="`wb-drawer-${side}`">
      <div
        v-if="modelValue"
        class="wb-drawer"
        :class="`wb-drawer--${side}`"
        role="dialog"
        aria-modal="true"
        :aria-label="title || undefined"
      >
        <div class="wb-drawer__mask" @click.self="maskClosable && requestClose()" />

        <aside
          ref="panelRef"
          class="wb-drawer__panel wb-glass"
          :class="`wb-drawer__panel--${material}`"
          :style="panelStyle"
        >
          <header v-if="title || $slots.header" class="wb-drawer__header">
            <slot name="header">
              <h2 class="wb-drawer__title">{{ title }}</h2>
            </slot>
            <WbIconButton icon="close" label="关闭" size="sm" @click="requestClose" />
          </header>

          <div class="wb-drawer__body">
            <slot />
          </div>

          <footer v-if="$slots.footer" class="wb-drawer__footer">
            <slot name="footer" :close="requestClose" />
          </footer>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="less">
.wb-drawer {
  position: fixed;
  inset: 0;
  z-index: @z-drawer;
}

.wb-drawer__mask {
  position: absolute;
  inset: 0;
  background: color-mix(in srgb, var(--wb-color-text-1) 34%, transparent);
  backdrop-filter: blur(3px);
}

.wb-drawer__panel {
  position: absolute;
  top: 0;
  bottom: 0;

  display: flex;
  flex-direction: column;
  max-width: 86vw;
  overflow: hidden;
}

.wb-drawer--left .wb-drawer__panel {
  left: 0;
  /* 左侧抽屉只圆右上与右下，贴边的一侧保持直角 */
  border-radius: 0 var(--wb-radius-xl) var(--wb-radius-xl) 0;
}

.wb-drawer--right .wb-drawer__panel {
  right: 0;
  border-radius: var(--wb-radius-xl) 0 0 var(--wb-radius-xl);
}

.wb-drawer__panel--standard {
  .glass(standard);
}
.wb-drawer__panel--light {
  .glass(light);
}

.wb-drawer__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: @space-3;
  padding: @space-4 @space-3 @space-2 @space-4;
}

.wb-drawer__title {
  font-size: @font-h2;
  font-weight: 700;
}

.wb-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: @space-2 @space-3 @space-4 @space-4;
}

.wb-drawer__footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: @space-2;
  padding: @space-3 @space-4;
  border-top: 1px solid var(--wb-glass-border-soft);
}

/* ---- 过渡 ---- */
.wb-drawer-left-enter-active,
.wb-drawer-left-leave-active,
.wb-drawer-right-enter-active,
.wb-drawer-right-leave-active {
  transition: opacity @dur-base @ease-out;

  .wb-drawer__panel {
    transition: transform @dur-base @ease-out;
  }
}

.wb-drawer-left-enter-from,
.wb-drawer-left-leave-to {
  opacity: 0;

  .wb-drawer__panel {
    transform: translateX(-100%);
  }
}

.wb-drawer-right-enter-from,
.wb-drawer-right-leave-to {
  opacity: 0;

  .wb-drawer__panel {
    transform: translateX(100%);
  }
}
</style>
