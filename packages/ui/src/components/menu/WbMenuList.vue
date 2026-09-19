<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { MenuItem } from '../../types';
import WbDivider from '../divider/WbDivider.vue';
import WbIcon from '../icon/WbIcon.vue';

defineOptions({ name: 'WbMenuList' });

interface Props {
  /** 菜单项（每项可带一层 `children`，见 MenuItem） */
  items: readonly MenuItem[];
}

defineProps<Props>();

const emit = defineEmits<{
  /** 选中某一项（禁用项与「带子菜单的容器项」都不会触发） */
  select: [item: MenuItem];
}>();

/** 子菜单的视口留白（与 WbContextMenu 的夹取口径一致） */
const SUB_MARGIN = 8;

/** 当前展开子菜单的项 key；null 表示没有展开 */
const openSubKey = ref<string | null>(null);

/** 子菜单是否翻到父项左侧（贴屏幕右缘时） */
const subFlipped = ref(false);

/** 菜单根元素：用来查展开中的子菜单（见下方 watch） */
const rootRef = ref<HTMLElement | null>(null);

/**
 * 是否有子菜单。
 *
 * @param item 菜单项
 * @returns 带子项时为 true
 */
function hasChildren(item: MenuItem): boolean {
  return (item.children?.length ?? 0) > 0;
}

/**
 * 选中某一项。
 *
 * 禁用项直接短路 —— 关闭与抛事件都交给外层浮层组件
 * （WbDropdown / WbContextMenu），它们各自知道关闭后要不要归还焦点。
 *
 * 带子菜单的项是**容器**：不抛 select，而是切换子菜单展开 ——
 * 触屏没有 hover，点击是那里唯一的展开方式。
 *
 * @param item 被点击的菜单项
 */
function select(item: MenuItem): void {
  if (item.disabled) return;

  if (hasChildren(item)) {
    openSubKey.value = openSubKey.value === item.key ? null : item.key;
    return;
  }

  emit('select', item);
}

/**
 * 鼠标移入某一项：有子菜单就展开它，没有就收起上一个。
 *
 * @param item 移入的菜单项
 */
function onItemEnter(item: MenuItem): void {
  openSubKey.value = hasChildren(item) ? item.key : null;
}

/**
 * 鼠标离开整行。
 *
 * 子菜单挂在**行的内部**，所以「父项 → 子菜单」这段移动始终在同一行的
 * DOM 子树里，不会触发它的 mouseleave —— 这正是子菜单不需要延迟关闭
 * 的原因（延迟关闭是给「子菜单渲染在别处、中间有真实空隙」的方案兜底的）。
 */
function onRowLeave(): void {
  openSubKey.value = null;
}

/**
 * 项上的方向键操作。
 *
 * → 展开子菜单并聚焦其中第一项；← 收起。
 * 两者都 `stopPropagation`：WbContextMenu 的面板也监听方向键
 * （用于在可见项之间移动焦点），不拦的话按一次 → 会既展开子菜单又把焦点挪走。
 *
 * @param event 键盘事件
 * @param item 当前项
 */
async function onItemKeydown(event: KeyboardEvent, item: MenuItem): Promise<void> {
  if (event.key === 'ArrowRight' && hasChildren(item)) {
    event.preventDefault();
    event.stopPropagation();
    openSubKey.value = item.key;

    await nextTick();
    rootRef.value
      ?.querySelector<HTMLButtonElement>('.wb-menu--sub .wb-menu__item:not(:disabled)')
      ?.focus();
    return;
  }

  if (event.key === 'ArrowLeft' && openSubKey.value === item.key) {
    event.preventDefault();
    event.stopPropagation();
    openSubKey.value = null;
  }
}

/*
 * 展开后测量：贴着屏幕右缘时子菜单会被切掉一半，翻到父项左侧。
 *
 * 用 DOM 查询而不是给子菜单挂模板 ref —— 那个 ref 在 v-for 里会被收集成
 * 数组，且「切换展开项」时旧项的 null 回调会把新项的值覆盖掉。
 */
watch(openSubKey, async (key) => {
  subFlipped.value = false;
  if (key === null) return;

  await nextTick();
  const panel = rootRef.value?.querySelector<HTMLElement>('.wb-menu--sub');
  if (!panel) return;

  if (panel.getBoundingClientRect().right > window.innerWidth - SUB_MARGIN) subFlipped.value = true;
});
</script>

<template>
  <div ref="rootRef" class="wb-menu" role="menu">
    <div
      v-for="item in items"
      :key="item.key"
      class="wb-menu__row"
      @mouseenter="onItemEnter(item)"
      @mouseleave="onRowLeave"
    >
      <WbDivider v-if="item.dividerBefore" spacing="sm" />

      <button
        class="wb-menu__item"
        :class="{ 'is-danger': item.danger, 'is-open': openSubKey === item.key }"
        type="button"
        role="menuitem"
        :aria-haspopup="hasChildren(item) ? 'menu' : undefined"
        :aria-expanded="hasChildren(item) ? openSubKey === item.key : undefined"
        :disabled="item.disabled"
        @click="select(item)"
        @keydown="onItemKeydown($event, item)"
      >
        <WbIcon v-if="item.icon" :name="item.icon" :size="15" />
        <span class="wb-menu__label">{{ item.label }}</span>
        <WbIcon v-if="hasChildren(item)" class="wb-menu__arrow" name="chevron-right" :size="14" />
      </button>

      <!--
        子菜单：绝对定位到父项右侧，且**挂在行的内部** ——
        鼠标从父项移进子菜单时始终在同一行的 DOM 子树里，不会触发行的
        mouseleave（否则子菜单刚展开就被关掉，表现为「永远点不到」）。
        子层级递归渲染本组件，样式与交互只有一份。
      -->
      <div
        v-if="hasChildren(item) && openSubKey === item.key"
        class="wb-menu wb-menu--sub wb-glass"
        :class="{ 'is-flipped': subFlipped }"
        role="menu"
      >
        <WbMenuList :items="item.children ?? []" @select="emit('select', $event)" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="less">
/* 菜单面板：从 WbDropdown 抽出共用（下拉与右键菜单的条目渲染只有一份） */
.wb-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 168px;
}

/* 行：子菜单的定位上下文，同时是 hover 的判定范围（含展开出来的子菜单） */
.wb-menu__row {
  position: relative;
}

.wb-menu__item {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 34px;
  padding: 0 10px;
  border-radius: @radius-sm;

  font-size: 13px;
  color: var(--wb-color-text-2);
  text-align: left;

  transition:
    background @dur-fast @ease-out,
    color @dur-fast @ease-out;

  .focus-ring();

  &:hover:not(:disabled) {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
}

/* 子菜单展开时父项保持高亮：指示「子菜单是从这里来的」 */
.wb-menu__item.is-open {
  color: var(--wb-color-text-1);
  background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
}

.wb-menu__item.is-danger {
  color: var(--wb-color-danger);

  &:hover:not(:disabled) {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 12%, transparent);
  }
}

.wb-menu__label {
  .truncate();
}

/* 子菜单箭头：靠右（label 的 truncate 会吃掉剩余空间，margin-left auto 才推得动） */
.wb-menu__arrow {
  flex: none;
  margin-left: auto;
  opacity: 0.55;
}

/*
  子菜单面板。
  溢在父面板之外，拿不到父面板的背景，必须自带玻璃底（wb-glass 类同时提供
  纯色降级，见 mixins.less 的说明）。
*/
.wb-menu--sub {
  position: absolute;
  /* 抵消父面板的 padding，让子菜单首项与父项顶对齐 */
  top: -@space-2;
  left: 100%;
  z-index: 1;

  min-width: 148px;
  margin-left: 6px;
  padding: @space-2;

  /* .glass 自带 radius-lg，子菜单用 md 更协调 —— 必须写在它之后 */
  .glass(strong);

  border-radius: var(--wb-radius-md);
  animation: wb-submenu-in @dur-fast @ease-out both;
}

/* 右侧空间不足时翻到左侧（见 watch(openSubKey)） */
.wb-menu--sub.is-flipped {
  left: auto;
  right: 100%;
  margin-right: 6px;
  margin-left: 0;
}

@keyframes wb-submenu-in {
  from {
    opacity: 0;
    transform: translateX(-4px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}
</style>
