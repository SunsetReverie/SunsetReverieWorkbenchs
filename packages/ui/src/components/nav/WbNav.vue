<script setup lang="ts">
import { computed } from 'vue';
import type { NavItem } from '../../types';
import WbIcon from '../icon/WbIcon.vue';

defineOptions({ name: 'WbNav' });

interface Props {
  /** 导航项 */
  items: readonly NavItem[];
  /** 当前激活项的 key */
  activeKey?: string;
  /**
   * 收起为图标条（56px）。
   * 由调用方决定何时收起（通常按断点：平板档收起、桌面档展开），
   * 组件自身不读断点 —— 保持组件是纯展示的，便于在 `/dev/ui` 上逐个状态验收。
   */
  collapsed?: boolean;
  /** 无障碍标签 */
  ariaLabel?: string;
  /**
   * 是否拦截 `href` 的默认跳转（默认拦截）。
   *
   * 渲染成 `<a href>` 是为了保住「中键 / Cmd+点击在新标签页打开」这个浏览器原生能力，
   * 但 SPA 里的跳转必须由 vue-router 接管 —— 否则会整页刷新。
   * 因此默认 `preventDefault()` 后只抛 `navigate` 事件，由应用层决定怎么跳。
   * 站外链接请设为 `false`，让浏览器正常打开。
   */
  interceptLinks?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  activeKey: '',
  collapsed: false,
  ariaLabel: '主导航',
  interceptLinks: true,
});

const emit = defineEmits<{
  /** 用户点击了某一项（禁用项不触发） */
  navigate: [key: string];
}>();

/** 是否处于图标条形态 */
const isCollapsed = computed(() => props.collapsed);

/**
 * 判断某项是否激活。
 *
 * 用「前缀匹配」而不是全等：`/todos/123` 应当让 `/todos` 保持高亮，
 * 否则进入详情页后侧栏会失去指示。
 *
 * @param key 导航项的 key
 * @returns 是否为激活项
 */
function isActive(key: string): boolean {
  if (!props.activeKey) return false;
  return props.activeKey === key || props.activeKey.startsWith(`${key}/`);
}

/**
 * 点击处理。
 *
 * @param item 导航项
 * @param event 鼠标事件
 */
function onSelect(item: NavItem, event: MouseEvent): void {
  if (item.disabled) {
    event.preventDefault();
    return;
  }
  // 有 href 且开启拦截时阻止默认跳转，交给应用层路由处理
  if (item.href && props.interceptLinks) {
    event.preventDefault();
  }
  emit('navigate', item.key);
}
</script>

<template>
  <nav class="wb-nav" :class="{ 'wb-nav--collapsed': isCollapsed }" :aria-label="ariaLabel">
    <component
      :is="item.href ? 'a' : 'button'"
      v-for="item in items"
      :key="item.key"
      class="wb-nav__item"
      :class="{ 'is-active': isActive(item.key), 'is-disabled': item.disabled }"
      :href="item.href"
      :type="item.href ? undefined : 'button'"
      :disabled="item.href ? undefined : item.disabled"
      :aria-current="isActive(item.key) ? 'page' : undefined"
      :title="isCollapsed ? item.label : undefined"
      @click="onSelect(item, $event)"
    >
      <WbIcon v-if="item.icon" class="wb-nav__icon" :name="item.icon" :size="19" />

      <span v-if="!isCollapsed" class="wb-nav__label">{{ item.label }}</span>

      <span
        v-if="item.badge && !isCollapsed"
        class="wb-nav__badge"
        :class="item.badgeTone === 'danger' ? 'wb-nav__badge--danger' : ''"
      >
        {{ item.badge }}
      </span>

      <!-- 收起态：角标退化成一个小圆点，否则在 56px 宽里会被压扁 -->
      <span
        v-else-if="item.badge"
        class="wb-nav__dot"
        :class="item.badgeTone === 'danger' ? 'wb-nav__dot--danger' : ''"
      />
    </component>
  </nav>
</template>

<style scoped lang="less">
.wb-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

/* 尺寸取自设计稿 .nav-item：高 44、圆角 14、字号 14 / 字重 500 */
.wb-nav__item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;

  height: 44px;
  padding: 0 13px;
  border-radius: 14px;

  font-size: 14px;
  font-weight: 500;
  color: var(--wb-color-text-2);
  text-align: left;
  text-decoration: none;
  cursor: pointer;

  transition:
    color @dur-fast @ease-out,
    background @dur-base @ease-out;

  .focus-ring();

  /* 图标默认降透明度（设计稿 .nav-item svg），激活时回到 1 */
  :deep(.wb-nav__icon) {
    flex: none;
    opacity: 0.8;
  }

  /* hover 用玻璃白高光（--wb-nav-hover-bg 亮暗各有一份）；
     激活项排除在外 —— 设计稿里 active 项 hover 保持渐变不变，
     否则会出现「选中的项一悬停渐变就消失」的怪态。 */
  &:hover:not(.is-disabled):not(.is-active) {
    color: var(--wb-color-text-1);
    background: var(--wb-nav-hover-bg);
  }
}

.wb-nav__item.is-active {
  color: var(--wb-color-on-primary);
  font-weight: 600;
  background: var(--wb-gradient);
  box-shadow:
    0 6px 18px var(--wb-glow),
    inset 0 1px 0 rgb(255 255 255 / 35%);

  /* 激活态必须整块立即切换：若 color 参与过渡，文字会先保持深色、
     再在渐变底上渐变成白色，出现一次明显的「黑→白」闪烁。 */
  transition: none;

  :deep(.wb-nav__icon) {
    opacity: 1;
  }
}

.wb-nav__item.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.wb-nav__label {
  flex: 1;
  min-width: 0;
  .truncate();
}

/* 文字角标（primary，如「New」）：设计稿 .badge —— 强调色淡底 + 强调色字。
   淡底用 color-mix 而不是 --wb-gradient-soft：后者只在 :root 定义、不随配色联动。 */
.wb-nav__badge {
  flex: none;
  height: 20px;
  padding: 0 8px;
  border-radius: @radius-pill;

  display: grid;
  place-items: center;

  font-size: 11px;
  font-weight: 600;
  color: var(--wb-color-primary);
  background: color-mix(in srgb, var(--wb-color-primary) 14%, transparent);
}

/* 数字角标（danger，如待办数）：设计稿 .nav-badge —— 淡红底红字，更紧凑 */
.wb-nav__badge--danger {
  min-width: 19px;
  height: 19px;
  padding: 0 5px;

  font-size: 10.5px;
  font-weight: 700;
  color: var(--wb-color-danger);
  background: color-mix(in srgb, var(--wb-color-danger) 16%, transparent);
}

/* 激活态下角标要与渐变底色区分开，改用半透明底 */
.wb-nav__item.is-active .wb-nav__badge {
  background: color-mix(in srgb, var(--wb-color-on-primary) 26%, transparent);
}

.wb-nav__dot {
  position: absolute;
  top: 9px;
  right: 9px;

  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--wb-color-primary);
}

.wb-nav__dot--danger {
  background: var(--wb-color-danger);
}

/* ---- 收起态：56px 图标条 ---- */
.wb-nav--collapsed .wb-nav__item {
  justify-content: center;
  padding: 0;
}

/* 触控档：导航项抬到 44px 以上 */
.only-bp(xs, {
  .wb-nav__item {
    min-height: @touch-target-min;
  }
});
.only-bp(sm, {
  .wb-nav__item {
    min-height: @touch-target-min;
  }
});
.only-bp(md, {
  .wb-nav__item {
    min-height: @touch-target-min;
  }
});
</style>
