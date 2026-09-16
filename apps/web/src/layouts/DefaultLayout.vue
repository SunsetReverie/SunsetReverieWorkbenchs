<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatCountdown } from '@workbench/core';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { ACCENT_DESCRIPTORS, type AccentKey } from '@workbench/shared';
import {
  WbAvatar,
  WbButton,
  WbIcon,
  WbIconButton,
  WbKbd,
  WbNav,
  useBreakpoint,
  useClickOutside,
  useThemeStore,
  type IconName,
  type NavItem,
} from '@workbench/ui';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';
import { useTodosStore } from '../stores/todos';
import { useNotesStore } from '../stores/notes';
import { useBookmarksStore } from '../stores/bookmarks';
import { useFilesStore } from '../stores/files';
import { useAiStore } from '../stores/ai';
import { useNotificationStore } from '../stores/notification';
import { useTagsStore } from '../stores/tags';
import { usePomodoroStore } from '../stores/pomodoro';

import { useAutoLock } from '../composables/useAutoLock';
import LockOverlay from '../components/LockOverlay.vue';
import CommandPalette from '../components/CommandPalette.vue';

/** 无操作自动锁定（阈值来自设置项 security.autoLockMinutes，0 = 从不） */
const autoLock = useAutoLock();

/** 业务 store：登出时需要清空，避免下一个会话看到上一个的数据 */
const todos = useTodosStore();
const notes = useNotesStore();
const bookmarks = useBookmarksStore();
const files = useFilesStore();
const ai = useAiStore();
const pomodoro = usePomodoroStore();
const notification = useNotificationStore();
const tags = useTagsStore();

/**
 * 侧栏导航配置。
 *
 * `to` 为空的模块尚未实现 —— 界面上表现为禁用 + 「规划中」角标，
 * 而不是可点但跳进白屏。这类「先占位但诚实标注」的处理，
 * 比让用户自己发现「点了没反应」体验好得多。
 */
const NAV_SOURCE: Array<{ key: string; label: string; icon: IconName; to?: string }> = [
  { key: 'dashboard', label: '仪表盘', icon: 'dashboard', to: '/dashboard' },
  { key: 'dev-ui', label: '组件预览', icon: 'palette', to: '/dev/ui' },
  { key: 'todos', label: '待办事项', icon: 'todo', to: '/todos' },
  { key: 'notes', label: '笔记文档', icon: 'note', to: '/notes' },
  { key: 'bookmarks', label: '收藏夹', icon: 'star', to: '/bookmarks' },
  { key: 'files', label: '文件管理', icon: 'folder', to: '/files' },
  { key: 'ai', label: 'AI 助手', icon: 'ai', to: '/ai' },
  { key: 'pomodoro', label: '番茄钟', icon: 'timer', to: '/pomodoro' },
  { key: 'tools', label: '工具箱', icon: 'tools', to: '/tools' },
  { key: 'stats', label: '数据看板', icon: 'chart', to: '/stats' },
  { key: 'notifications', label: '通知中心', icon: 'bell', to: '/notifications' },
  { key: 'settings', label: '设置', icon: 'settings', to: '/settings' },
];

/**
 * 转换成 WbNav 的通用导航项。
 *
 * 组件只认 `key / href / disabled / badge`，不认识路由 ——
 * 路由职责由应用层通过 `navigate` 事件承担，组件库因此不依赖 vue-router。
 */
const NAV_ITEMS = computed<NavItem[]>(() =>
  NAV_SOURCE.map((item) => ({
    key: item.key,
    label: item.label,
    icon: item.icon,
    href: item.to,
    disabled: !item.to,
    badge: item.to ? undefined : '规划中',
  })),
);

/**
 * 当前激活的导航 key。
 *
 * 把路由路径映射回导航项，**用前缀匹配**：`/notes/123` 应当让「笔记」保持高亮，
 * 否则进入详情页后侧栏会失去位置指示。
 * 之所以在这里算而不是把 `route.path` 直接丢给组件：两者一个是「路由路径」、
 * 一个是「导航标识」，混用会在路径带参数时静默失配。
 */
const activeNavKey = computed(() => {
  const matched = NAV_SOURCE.find(
    (item) => item.to && (route.path === item.to || route.path.startsWith(`${item.to}/`)),
  );
  return matched?.key ?? '';
});

const route = useRoute();
const router = useRouter();
const theme = useThemeStore();
const auth = useAuthStore();
const settings = useSettingsStore();
const { bp } = useBreakpoint();

/** 配色弹层是否展开 */
const paletteOpen = ref(false);
const paletteRef = ref<HTMLElement | null>(null);
useClickOutside(paletteRef, { enabled: paletteOpen, onClose: () => (paletteOpen.value = false) });

/** 侧栏抽屉是否展开（手机档） */
const drawerOpen = ref(false);

/**
 * 命令面板（⌘K 全局搜索）是否展开。
 *
 * ⚠️ 注意与上面的 `paletteOpen`（**配色弹层**）区分 ——
 * 两者名字相近但完全无关，混用会让配色选择器突然变成搜索框。
 */
const commandOpen = ref(false);

onMounted(async () => {
  /*
   * 未读数轮询只在布局层启动一次。
   *
   * 放这里而不是放通知页：红点要在**任何页面**都能更新，
   * 而布局是唯一一个跨页面存活的地方。
   */
  notification.startPolling();
  void notification.loadUnread();

  window.addEventListener('keydown', onGlobalKeydown);

  /*
   * 恢复番茄计时。
   *
   * 放在布局而不是番茄页面里，有两个必须的理由：
   * 1. 在别的页面刷新时也要能接上 —— 否则计时会停在刷新前那一刻，
   *    而用户以为自己还在专注；
   * 2. 顶栏胶囊要在任何页面都能显示剩余时间。
   *
   * 设置由路由守卫加载，这里只等它完成再读 `pomodoro.runningSession`。
   */
  if (!settings.loaded) await settings.load();
  await pomodoro.restore();
});
onBeforeUnmount(() => window.removeEventListener('keydown', onGlobalKeydown));

/**
 * 切换配色。
 * @param key 配色方案 key
 */
function selectAccent(key: AccentKey): void {
  theme.setAccent(key);
  paletteOpen.value = false;
}

/**
 * 导航跳转。
 *
 * WbNav 只抛 key，路由在这里决定 —— 因此组件库不需要依赖 vue-router，
 * 桌面端（若将来用不同的路由方案）也能复用同一个组件。
 *
 * @param key 被点击的导航项 key
 */
function navigate(key: string): void {
  const target = NAV_SOURCE.find((item) => item.key === key);
  if (!target?.to) return;
  void router.push(target.to);
  drawerOpen.value = false;
}

/** 退出登录 */
async function handleLogout(): Promise<void> {
  await auth.logout();
  // 复位设置标记：否则下一个会话会以为设置已加载，从而跳过拉取
  settings.reset();
  // 业务 store 也要清：否则重新登录时列表会先闪出上一个会话的数据
  todos.reset();
  notes.reset();
  bookmarks.reset();
  files.reset();
  ai.reset();
  notification.reset();
  tags.reset();
  pomodoro.reset();
  void router.push({ name: 'login' });
}

/**
 * 全局快捷键：⌘K / Ctrl+K 打开命令面板。
 *
 * 同时支持两套修饰键：Windows/Linux 用 Ctrl，macOS 用 ⌘ ——
 * 桌面端打包后两种平台都要能用，只绑一个会让一半用户以为没做。
 *
 * @param event 键盘事件
 */
function onGlobalKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    commandOpen.value = true;
  }
}

/** 打开命令面板（顶栏搜索按钮用） */
function openPalette(): void {
  commandOpen.value = true;
}
</script>

<template>
  <div class="shell">
    <!-- ================= 侧栏 ================= -->
    <aside class="sidebar wb-glass" :class="{ 'sidebar--open': drawerOpen }">
      <div class="brand">
        <div class="brand-logo">
          <WbIcon name="note" :size="18" />
        </div>
        <div>
          <div class="brand-name">我的工作台</div>
          <div class="brand-sub">Liquid Glass</div>
        </div>
        <WbIconButton
          class="brand-close"
          icon="close"
          label="关闭导航"
          size="sm"
          @click="drawerOpen = false"
        />
      </div>

      <WbNav
        class="sidebar-nav"
        :items="NAV_ITEMS"
        :active-key="activeNavKey"
        aria-label="主导航"
        @navigate="navigate"
      />

      <div class="sidebar-foot">
        <div class="user-chip">
          <WbAvatar :text="auth.user?.avatarText || 'X'" size="sm" />
          <div class="user-chip__meta">
            <div class="user-chip__name">{{ auth.user?.displayName || '本地用户' }}</div>
            <div class="user-chip__sub">本地模式</div>
          </div>
        </div>
        <WbButton variant="ghost" size="sm" block @click="handleLogout">退出登录</WbButton>
      </div>
    </aside>

    <!-- 手机档遮罩 -->
    <div v-if="drawerOpen" class="sidebar-mask" @click="drawerOpen = false" />

    <!-- ================= 主区 ================= -->
    <div class="main">
      <header class="topbar">
        <WbIconButton
          v-if="bp === 'xs' || bp === 'sm'"
          icon="more"
          label="打开导航"
          @click="drawerOpen = true"
        />

        <!-- 搜索是「命令面板的触发器」而不是输入框：
             它本身不接受输入，点击（或 ⌘K）打开命令面板再输入 ——
             这样顶栏始终只占一行，而且有一个统一的键盘入口。 -->
        <button
          class="topbar-search"
          type="button"
          aria-label="打开搜索（⌘K）"
          @click="openPalette"
        >
          <WbIcon name="search" :size="16" />
          <span class="topbar-search__text">搜索笔记、待办、收藏…</span>
          <WbKbd :keys="['⌘', 'K']" />
        </button>

        <div class="topbar-actions">
          <!--
            番茄钟常驻胶囊。
            只在计时中显示：空闲时顶栏不该多一个没信息量的按钮。
            放顶栏而不是只放番茄页，是因为计时器是**跨页面**的 ——
            用户在笔记页也该看得见还剩多久。
          -->
          <button
            v-if="pomodoro.running"
            class="pomo-pill"
            :class="{ 'is-paused': pomodoro.paused, 'is-break': !pomodoro.isFocus }"
            type="button"
            :aria-label="`番茄钟剩余 ${formatCountdown(pomodoro.remaining)}，点击查看`"
            @click="router.push({ name: 'pomodoro' })"
          >
            <WbIcon name="timer" :size="14" />
            <span class="pomo-pill__time">{{ formatCountdown(pomodoro.remaining) }}</span>
          </button>

          <!-- 配色切换 -->
          <div ref="paletteRef" class="palette-wrap">
            <WbIconButton
              icon="palette"
              label="配色方案"
              :active="paletteOpen"
              @click="paletteOpen = !paletteOpen"
            />
            <div v-if="paletteOpen" class="palette-pop wb-glass">
              <button
                v-for="item in ACCENT_DESCRIPTORS"
                :key="item.key"
                class="acc-chip"
                :class="{ 'is-active': item.key === theme.accent }"
                type="button"
                @click="selectAccent(item.key)"
              >
                <!--
                  每个色点的 data-accent 会就地重设该元素的 CSS 变量，
                  因此 9 个点能同时显示各自的颜色，而 TS 侧不需要写任何色值。
                -->
                <i class="acc-chip__dot" :data-accent="item.key" />
                <span>{{ item.label }}</span>
                <WbIcon v-if="item.key === theme.accent" name="check" :size="13" />
              </button>
            </div>
          </div>

          <!-- 主题切换 -->
          <WbIconButton
            :icon="theme.isDark ? 'moon' : 'sun'"
            :label="theme.isDark ? '切换到浅色' : '切换到深色'"
            @click="theme.toggleTheme()"
          />

          <!--
            通知入口。
            未读时在按钮右上角点一个红点，并把未读数写进 aria-label ——
            红点对读屏软件是不可见的，只靠颜色传达「有几条未读」
            等于对这部分用户完全没传达。
          -->
          <span class="bell">
            <WbIconButton
              icon="bell"
              :label="notification.unread > 0 ? `通知，${notification.unread} 条未读` : '通知'"
              @click="router.push({ name: 'notifications' })"
            />
            <i v-if="notification.unread > 0" class="bell__dot" />
          </span>

          <WbAvatar :text="auth.user?.avatarText || 'X'" size="sm" />
        </div>
      </header>

      <main class="content">
        <RouterView />
      </main>
    </div>

    <!-- 命令面板（⌘K 全局搜索） -->
    <CommandPalette v-if="commandOpen" @close="commandOpen = false" />

    <!-- 无操作自动锁定。z-index 高于一切内容，挂在这里意味着登录页不会误锁 -->
    <LockOverlay
      v-if="autoLock.locked.value"
      :username="auth.user?.displayName || auth.user?.username"
      :pending="autoLock.unlocking.value"
      :error-message="autoLock.unlockError.value"
      :session-expired="autoLock.sessionExpired.value"
      @unlock="autoLock.unlock"
      @signout="autoLock.signOut"
    />
  </div>
</template>

<style scoped lang="less">
/* ============================================================
   应用外壳
   ------------------------------------------------------------
   三件事缺一不可（都直接对应设计稿的 .shell）：
     1. padding      外层留白，否则卡片顶到窗口边缘；
     2. gap          侧栏与主区之间的间隙；
     3. max-width    超宽屏上限 + 居中。

   第 3 点最容易被当成可选项而漏掉：只加 16px 内边距而不限宽，
   在 2K 屏上那 16px 会显得「像没有」，而卡片会被拉成极扁的长条
   （今日待办一行几百像素宽），可读性很差。
   ============================================================ */
.shell {
  display: flex;
  gap: @space-4;
  min-height: 100vh;
  max-width: @shell-max-w;
  padding: @space-4;
  margin: 0 auto;
}

/* ---------- 侧栏 ----------
   移动档：off-canvas 抽屉（fixed 贴左，滑出）
   桌面档：sticky 浮动面板 —— 与设计稿一致，四周留白、四角全圆，
           而不是一条从顶到底的贴边固定栏。 */
.sidebar {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: @z-sidebar;

  display: flex;
  flex-direction: column;
  width: @sidebar-w;
  padding: @space-4 @space-3;

  /* 抽屉态只需要圆右侧两角（左侧被窗口裁掉） */
  border-radius: 0 var(--wb-radius-xl) var(--wb-radius-xl) 0;

  transform: translateX(-100%);
  transition: transform @dur-base @ease-out;

  .bp-md({
    position: sticky;
    inset: auto;
    top: @space-4;
    flex: none;
    align-self: flex-start;

    /* 高度锁定在一屏之内，内部导航区自己滚动 */
    height: calc(100vh - @space-4 * 2);
    border-radius: var(--wb-radius-xl);
    transform: none;
  });
}

.sidebar--open {
  transform: none;
}

.sidebar-mask {
  position: fixed;
  inset: 0;
  z-index: @z-drawer;
  background: color-mix(in srgb, var(--wb-color-text-1) 32%, transparent);
  backdrop-filter: blur(2px);

  .bp-md({
    display: none;
  });
}

.brand {
  display: flex;
  align-items: center;
  gap: @space-3;
  padding: 0 @space-2 @space-5;
}

.brand-logo {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 14px;
  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  box-shadow: 0 6px 16px var(--wb-glow);
}

.brand-name {
  font-size: 15px;
  font-weight: 700;
}
.brand-sub {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* 关闭按钮只在抽屉态出现 */
.brand-close {
  margin-left: auto;

  .bp-md({
    display: none;
  });
}

/* 导航本身的外观全在 WbNav 里；这里只负责它在侧栏中的占位与滚动 */
.sidebar-nav {
  flex: 1;
  overflow-y: auto;
}

.sidebar-foot {
  padding-top: @space-4;
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

.user-chip {
  display: flex;
  align-items: center;
  gap: @space-2;
  min-width: 0;
}

.user-chip__meta {
  min-width: 0;
}
.user-chip__name {
  font-size: 13px;
  font-weight: 600;
  .truncate();
}
.user-chip__sub {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

/* ---------- 主区 ----------
   侧栏在桌面档已改为参与布局的 sticky 面板，因此这里**
   不再需要 margin-left** —— 间距由 .shell 的 gap 提供。
   保留 margin-left 会让侧栏与主区之间多出一整条侧栏宽度。 */
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

/* 顶栏只留很小的左右内边距（8px）：外层 .shell 已经给了 16px，
   这里再加 20px 会让搜索框比下方的卡片明显内缩，两者对不齐。 */
.topbar {
  display: flex;
  align-items: center;
  gap: @space-3;

  padding: 0 @space-2 @space-3;
  min-height: @topbar-h;
}

/* 搜索是**按钮**（命令面板触发器），不是输入框：
   命令面板尚未实现，readonly input 会让人以为能输入。
   因此键盘焦点走 .focus-ring()（button 语义），而不是 :focus-within。 */
.topbar-search {
  display: flex;
  align-items: center;
  gap: @space-2;

  flex: 1;
  max-width: 380px;
  height: 38px;
  padding: 0 12px;
  border-radius: 13px;

  /* button 默认居中，这里是「伪输入框」，文案必须靠左 */
  text-align: left;
  color: var(--wb-color-text-3);
  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  transition:
    border-color @dur-fast @ease-out,
    background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    border-color: var(--wb-glass-border);
    color: var(--wb-color-text-2);
  }

  /* 手机档收成图标，避免顶栏被撑爆 */
  display: none;

  .bp-sm({
    display: flex;
  });
}

.pomo-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;

  height: 30px;
  padding: 0 11px;
  border-radius: @radius-pill;

  font-size: 12.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--wb-color-on-primary);

  background: var(--wb-gradient);
  box-shadow: 0 4px 12px var(--wb-glow);

  .focus-ring();

  /* 暂停时去饱和：一眼能看出「它没在走」 */
  &.is-paused {
    opacity: 0.55;
  }

  /* 休息阶段用中性色，与专注区分开 */
  &.is-break {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 16%, transparent);
    box-shadow: none;
  }
}

.topbar-search__text {
  flex: 1;
  min-width: 0;
  font-size: 13px;

  .truncate();
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: @space-2;
  margin-left: auto;
}

/* 铃铛与未读红点的包裹层：红点要相对按钮定位，
   因此不能直接挂在按钮上（WbIconButton 内部结构不该被外部改） */
.bell {
  position: relative;
  display: inline-flex;
}

.bell__dot {
  position: absolute;
  top: 4px;
  right: 4px;

  width: 7px;
  height: 7px;
  border-radius: 50%;

  background: var(--wb-color-danger, var(--wb-color-warning));
  /* 描一圈底色，让红点在任何图标上都看得清 */
  box-shadow: 0 0 0 1.5px var(--wb-color-surface-solid);

  /* 纯装饰元素：未读数已经写在按钮的 aria-label 里 */
  pointer-events: none;
}

/* 注意：顶栏刻意**不放**玻璃浓度控件 ——
   它属于「设置 › 外观」，属于偶尔调一次的偏好，
   摆在这里会挤占空间并让顶栏失去焦点（见 docs/落地陷阱与验收清单.md §6）。
   需要调节时去 /dev/ui 的验收控制台。 */

/* ---------- 配色弹层 ---------- */
.palette-wrap {
  position: relative;
}

.palette-pop {
  position: absolute;
  top: 46px;
  right: 0;
  z-index: @z-dropdown;

  width: 198px;
  padding: @space-2;
  display: flex;
  flex-direction: column;
  gap: 2px;

  border-radius: var(--wb-radius-md);
  animation: wb-fade-up @dur-fast @ease-out both;
}

.acc-chip {
  display: flex;
  align-items: center;
  gap: @space-2;

  width: 100%;
  height: 36px;
  padding: 0 10px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  color: var(--wb-color-text-2);
  text-align: left;

  transition: background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 12%, transparent);
  }
}

.acc-chip.is-active {
  color: var(--wb-color-text-1);
  font-weight: 600;
  background: color-mix(in srgb, var(--wb-color-primary) 10%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wb-color-primary) 40%, transparent);
}

.acc-chip__dot {
  width: 16px;
  height: 16px;
  flex: none;
  border-radius: 50%;
  background: var(--wb-accent-dot);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 35%);
}

@keyframes wb-fade-up {
  from {
    opacity: 0;
    transform: translateY(-6px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

/* 内容区**不再自带左右内边距**：外层 .shell 已经提供了留白，
   这里再加一层会让卡片与顶栏搜索框错位（设计稿里两者本就相差 8px）。 */
.content {
  flex: 1;
  min-width: 0;
  padding-bottom: @space-5;
}
</style>
