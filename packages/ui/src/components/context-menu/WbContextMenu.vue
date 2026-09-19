<script setup lang="ts">
import { nextTick, onScopeDispose, ref, watch } from 'vue';
import type { MenuItem } from '../../types';
import { useClickOutside } from '../../composables/useClickOutside';
import WbMenuList from '../menu/WbMenuList.vue';

defineOptions({ name: 'WbContextMenu' });

interface Props {
  /** 菜单项 */
  items: readonly MenuItem[];
}

defineProps<Props>();

const emit = defineEmits<{
  /** 选中某一项（禁用项不会触发） */
  select: [key: string];
}>();

const panelRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);

/** 面板定位（视口坐标 + fixed） */
const style = ref<Record<string, string>>({ left: '0px', top: '0px' });

/** 视口边缘留白，与 useFloatingPosition 一致 */
const MARGIN = 8;

/**
 * 在指定视口坐标打开菜单。
 *
 * 坐标会被**夹取到视口内** —— 在屏幕右缘 / 底缘右键时，菜单整体收进来
 * 而不是被切掉一半。先按原始坐标渲染再测量夹取：面板尺寸要等挂载后才知道，
 * 直接用原始坐标渲染能保证第一帧就出现在鼠标处（不会闪一下）。
 *
 * ⚠️ 调用方要自己拦掉浏览器的原生右键菜单（`@contextmenu.prevent`，
 * 或按命中与否条件式 `event.preventDefault()`）—— 否则会和本菜单叠在一起。
 * 组件内拦不了：open 是命令式的，拿不到触发它的那个事件。
 *
 * @param x 视口 x（通常是 contextmenu 事件的 clientX）
 * @param y 视口 y
 */
async function open(x: number, y: number): Promise<void> {
  style.value = { left: `${x}px`, top: `${y}px` };
  isOpen.value = true;

  await nextTick();
  const el = panelRef.value;
  if (!el) return;

  const rect = el.getBoundingClientRect();
  const left = Math.min(
    Math.max(x, MARGIN),
    Math.max(MARGIN, window.innerWidth - rect.width - MARGIN),
  );
  const top = Math.min(
    Math.max(y, MARGIN),
    Math.max(MARGIN, window.innerHeight - rect.height - MARGIN),
  );
  style.value = { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` };

  // 焦点进面板：方向键导航与 Esc 都依赖面板持有焦点
  el.focus();
}

/** 关闭 */
function close(): void {
  isOpen.value = false;
}

/**
 * 选中菜单项：先关面板再抛事件（与 WbDropdown 一致 ——
 * 顺序反过来会让「点击后弹确认框」出现面板悬在上面的残留）。
 *
 * @param item 被点击的菜单项
 */
function onSelect(item: MenuItem): void {
  close();
  emit('select', item.key);
}

/**
 * 面板键盘操作。
 *
 * Esc 必须 stopPropagation：右键菜单可能开在弹窗、抽屉之上，
 * Esc 若继续冒泡会把底层浮层一起关掉 —— 用户按一次 Esc 只想关一层。
 * 方向键 / Home / End 在菜单项之间移动焦点，Enter 由 button 原生触发点击。
 *
 * @param event 键盘事件
 */
function onPanelKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.stopPropagation();
    close();
    return;
  }

  const items = Array.from(
    panelRef.value?.querySelectorAll<HTMLButtonElement>('.wb-menu__item:not(:disabled)') ?? [],
  );
  if (items.length === 0) return;

  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  let next = -1;

  if (event.key === 'ArrowDown') next = current < 0 ? 0 : Math.min(current + 1, items.length - 1);
  else if (event.key === 'ArrowUp')
    next = current < 0 ? items.length - 1 : Math.max(current - 1, 0);
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = items.length - 1;

  if (next >= 0) {
    event.preventDefault();
    items[next]?.focus();
  }
}

// 点击外部关闭。Esc 不走这里的全局监听 —— 面板自己的 keydown 要 stopPropagation，
// 全局监听拦不到冒泡时机（见 onPanelKeydown）
useClickOutside(panelRef, { enabled: isOpen, escape: false, onClose: close });

// 滚动时关闭：菜单锚定的是打开时的一个点，滚动后它悬在半空毫无意义。
// capture 阶段监听，任何容器的滚动都能捕获
watch(isOpen, (on) => {
  if (on) window.addEventListener('scroll', close, true);
  else window.removeEventListener('scroll', close, true);
});
onScopeDispose(() => window.removeEventListener('scroll', close, true));

defineExpose({ open, close, isOpen });
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      ref="panelRef"
      class="wb-context-menu wb-glass"
      :style="style"
      tabindex="-1"
      @keydown="onPanelKeydown"
      @contextmenu.prevent
    >
      <!-- 条目渲染在 WbMenuList（与 WbDropdown 共用同一份） -->
      <WbMenuList :items="items" @select="onSelect" />
    </div>
  </Teleport>
</template>

<style scoped lang="less">
.wb-context-menu {
  position: fixed;
  z-index: @z-dropdown;
  min-width: 168px;
  padding: @space-2;
  border-radius: var(--wb-radius-md);
  animation: wb-context-menu-in @dur-fast @ease-out both;

  /* 焦点框由菜单项自己画，面板不要双重描边 */
  &:focus {
    outline: none;
  }
}

@keyframes wb-context-menu-in {
  from {
    opacity: 0;
    transform: scale(0.98);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
