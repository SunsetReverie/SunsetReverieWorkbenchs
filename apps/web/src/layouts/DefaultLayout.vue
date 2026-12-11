<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { formatCountdown, notificationTimeLabel } from '@workbench/core';
import { RouterView, useRoute, useRouter } from 'vue-router';
import {
  ACCENT_DESCRIPTORS,
  type AccentKey,
  type Notification,
  type Paginated,
} from '@workbench/shared';
import {
  WbAvatar,
  WbDropdown,
  WbIcon,
  WbIconButton,
  WbKbd,
  WbNav,
  WbPopover,
  useBreakpoint,
  useClickOutside,
  useThemeStore,
  type MenuItem,
  type NavItem,
} from '@workbench/ui';
import { api } from '../api/client';
import { NAV_SOURCE } from '../constants/nav';
import { NOTIFICATION_ROUTE_OF, NOTIFICATION_TYPE_VISUAL } from '../constants/notification';
import { useAuthedImage } from '../lib/authed-image';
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
import { useMoodStore } from '../stores/mood';
import { useScheduleStore } from '../stores/schedule';
import { usePasswordStore } from '../stores/password';

import { useAutoLock } from '../composables/useAutoLock';
import AppLogo from '../components/AppLogo.vue';
import LockOverlay from '../components/LockOverlay.vue';
import CommandPalette from '../components/CommandPalette.vue';

/** 无操作自动锁定（阈值来自设置项 security.autoLockMinutes，0 = 从不） */
const autoLock = useAutoLock();

const settings = useSettingsStore();

/** 业务 store：登出时需要清空，避免下一个会话看到上一个的数据 */
const todos = useTodosStore();
const notes = useNotesStore();
const bookmarks = useBookmarksStore();
const files = useFilesStore();
const ai = useAiStore();
const pomodoro = usePomodoroStore();
const mood = useMoodStore();
const schedule = useScheduleStore();
const password = usePasswordStore();
const notification = useNotificationStore();
const tags = useTagsStore();

/**
 * 待办角标：今天的待办数（设计稿 nav-badge「3」）。
 * 数据来自统计接口的 `counts.today`（契约注释即「侧栏与仪表盘共用」）；
 * 为 0 或尚未加载时不显示 —— 空角标比「0」更有信息量。
 */
const todoBadge = computed(() => {
  const n = todos.stats?.counts.today ?? 0;
  return n > 0 ? String(n) : undefined;
});

/**
 * 转换成 WbNav 的通用导航项。
 *
 * 组件只认 `key / href / disabled / badge`，不认识路由 ——
 * 路由职责由应用层通过 `navigate` 事件承担，组件库因此不依赖 vue-router。
 */
/**
 * 侧栏实际显示的导航项：按用户偏好（设置 › 外观 › 侧边栏菜单）过滤。
 *
 * 偏好尚未从服务端加载时按全量展示 —— 先空一块再补齐会明显闪一下。
 * 「设置」**强制保留**：它是设置页的唯一入口（命令面板只做搜索），
 * 被藏掉后用户将没有任何途径再打开这些开关 —— 这条防线放在渲染端而不是
 * 只靠设置页禁用按钮，手改的库数据同样锁不死。
 */
const NAV_ITEMS = computed<NavItem[]>(() =>
  NAV_SOURCE.filter((item) => {
    if (item.key === 'settings') return true;
    const visible = settings.data?.['sidebar.navs'];
    return !visible || visible.includes(item.key);
  }).map((item) => ({
    key: item.key,
    label: item.label,
    icon: item.icon,
    href: item.to,
    disabled: !item.to,
    badge: item.key === 'todos' ? todoBadge.value : item.to ? item.badge : '规划中',
    badgeTone: item.badgeTone,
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

/**
 * 头像地址（经鉴权处理）。
 *
 * 侧栏与顶栏两处头像是**同一个源**，只在这里处理一次：
 * 桌面端需要带着 token 把图片取回来（`<img>` 带不了自定义头），
 * 两处各处理一次就会发两次请求。
 */
const avatarSrc = useAuthedImage(computed(() => auth.user?.avatarUrl ?? null));
const { bp } = useBreakpoint();

/** 配色弹层是否展开 */
const paletteOpen = ref(false);
const paletteRef = ref<HTMLElement | null>(null);
useClickOutside(paletteRef, { enabled: paletteOpen, onClose: () => (paletteOpen.value = false) });

/**
 * 用户菜单（侧栏底部三个点）是否展开。
 *
 * 打开途径有两个：鼠标移入用户区（设计稿交互）、点击/键盘聚焦三个点。
 * 菜单 DOM 挂在 user-chip 内部，指针进入菜单后不算移出用户区；
 * 但菜单与用户区之间有 8px 视觉间隙，穿过间隙期间 mouseleave 仍会触发，
 * 因此关闭走 120ms 延迟（scheduleUserMenuClose），进入菜单即取消。
 */
const userMenuOpen = ref(false);
const userChipRef = ref<HTMLElement | null>(null);
useClickOutside(userChipRef, {
  enabled: userMenuOpen,
  onClose: () => (userMenuOpen.value = false),
});

/** 用户菜单延迟关闭计时器 id（null = 当前没有待执行的关闭） */
let userMenuCloseTimer: number | null = null;

/**
 * 延迟关闭用户菜单。
 *
 * 鼠标从用户区移向菜单必须穿过 8px 间隙，此期间指针不在任何相关元素上，
 * 直接关闭会导致「菜单还没碰到就消失」。延迟 120ms 留出穿过间隙的时间，
 * 若期间鼠标进入菜单/用户区，由 cancelUserMenuClose 取消本次关闭。
 *
 * @returns 无
 * @throws 不会抛出异常
 */
function scheduleUserMenuClose(): void {
  cancelUserMenuClose();
  userMenuCloseTimer = window.setTimeout(() => {
    userMenuCloseTimer = null;
    userMenuOpen.value = false;
  }, 120);
}

/**
 * 取消延迟关闭（鼠标已进入用户区或菜单，说明用户仍在交互）。
 *
 * @returns 无
 * @throws 不会抛出异常
 */
function cancelUserMenuClose(): void {
  if (userMenuCloseTimer !== null) {
    window.clearTimeout(userMenuCloseTimer);
    userMenuCloseTimer = null;
  }
}

/**
 * 鼠标移入用户区：取消待执行的关闭并立即展开菜单。
 *
 * @returns 无
 * @throws 不会抛出异常
 */
function onUserChipEnter(): void {
  cancelUserMenuClose();
  userMenuOpen.value = true;
}

/**
 * 鼠标移出用户区：不立即关闭，延迟 120ms 等鼠标穿过间隙或进入菜单。
 *
 * @returns 无
 * @throws 不会抛出异常
 */
function onUserChipLeave(): void {
  scheduleUserMenuClose();
}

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

  /*
   * 待办角标的数据源：拉一次今日计数。
   * 之后在待办页的增删改都会让 store 重取统计，这里的 computed 自动跟着变 ——
   * 布局层只负责「首次有数」，不重复订阅。
   */
  void todos.fetchStats();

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
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeydown);
  cancelUserMenuClose();
});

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

/** 退出登录（用户菜单项触发） */
async function handleLogout(): Promise<void> {
  userMenuOpen.value = false;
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
  mood.reset();
  schedule.reset();
  password.reset();
  void router.push({ name: 'login' });
}

/* ==================== 顶栏通知预览 ==================== */

/** 预览条数：面板里放得下，又足以覆盖「最近发生的事」 */
const PREVIEW_SIZE = 5;

/** 最新几条通知（悬停铃铛的预览菜单） */
const previewItems = ref<Notification[]>([]);
/** 预览是否在加载（首次打开无缓存时给反馈；有缓存时静默刷新不闪） */
const previewLoading = ref(false);

/**
 * 拉取预览数据。面板**每次打开都刷新**：预览的价值在于「最新」，
 * 而 30 秒一轮的未读轮询不含列表数据，不能复用。
 *
 * 失败静默：预览是锦上添花，失败时保留上次的数据/空态即可，
 * 「前往通知中心」仍能看到真相 —— 弹 toast 反而打断悬停的轻量语境。
 */
async function loadPreview(): Promise<void> {
  previewLoading.value = previewItems.value.length === 0;
  try {
    const data = await api.get<Paginated<Notification>>('/notifications', {
      page: 1,
      pageSize: PREVIEW_SIZE,
    });
    previewItems.value = data.list;
  } catch {
    /* 保留旧数据，下次打开再试 */
  } finally {
    previewLoading.value = false;
  }
}

/**
 * 点击预览里的一条：标已读 + 跳到关联实体 —— 与通知中心的 openItem 同一行为。
 * 没有关联实体的通知（如系统消息）没有详情页，去通知中心看完整列表。
 */
function openPreviewItem(item: Notification): void {
  if (!item.isRead) void notification.markReadRemote(item.id).catch(() => undefined);
  const route = item.relatedType ? NOTIFICATION_ROUTE_OF[item.relatedType] : undefined;
  void router.push(route ?? { name: 'notifications' });
}

/** 前往通知中心（面板底部入口 / 铃铛点击） */
function gotoNotifications(): void {
  void router.push({ name: 'notifications' });
}

/** 顶栏头像的下拉菜单项（hover 展开） */
const USER_MENU_ITEMS: MenuItem[] = [
  { key: 'profile', label: '修改个人信息', icon: 'edit' },
  { key: 'logout', label: '退出登录', icon: 'logout', danger: true },
];

/**
 * 顶栏头像菜单的分发。
 *
 * @param key 被点击的菜单项 key
 */
function onUserMenuSelect(key: string): void {
  if (key === 'profile') {
    void router.push({ name: 'settings', query: { panel: 'profile' } });
  } else if (key === 'logout') {
    void handleLogout();
  }
}

/** 侧栏用户菜单：跳转个人信息面板 */
function goProfile(): void {
  userMenuOpen.value = false;
  void router.push({ name: 'settings', query: { panel: 'profile' } });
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
    <!--
      顶部拖动条：darwin 下 .shell 顶部让出了交通灯带（一条空白背景），
      这条带不属于任何拖动容器 —— 不补的话，用户抓着窗口顶边（最本能的
      位置）会拖不动窗口。非桌面端或非 darwin 高度为 0，不占位。
    -->
    <div class="drag-strip" aria-hidden="true"></div>
    <!-- ================= 侧栏 ================= -->
    <!--
      宽度由 --wb-sidebar-width 驱动（设置页外观 → 侧栏宽度）。
      变量挂在侧栏自身而非 shell：窄屏抽屉态也复用同一宽度，视觉一致。
    -->
    <aside
      class="sidebar wb-glass"
      :class="{ 'sidebar--open': drawerOpen }"
      :style="{ '--wb-sidebar-width': `${settings.sidebarWidth}px` }"
    >
      <div class="brand">
        <div class="brand-logo">
          <!-- 品牌 Logo：容器本身是渐变底，图标走 on-brand（白）档 -->
          <AppLogo :size="23" tone="on-brand" />
        </div>
        <div>
          <div class="brand-name">夕梦工作助手</div>
          <div class="brand-sub">SunsetReverie</div>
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
        <!--
          用户区：设计稿没有独立的退出按钮，登出收进右侧三个点的菜单里。
          菜单打开途径：鼠标移入用户区（设计稿交互）/ 点击或聚焦三个点（键盘与触屏兜底）。
        -->
        <div
          ref="userChipRef"
          class="user-chip"
          @mouseenter="onUserChipEnter"
          @mouseleave="onUserChipLeave"
        >
          <!-- 设计稿 .avatar 统一 36px（md）：sm 的 28px 在顶栏会比 38px 的图标按钮矮一截 -->
          <WbAvatar :text="auth.user?.avatarText || 'X'" :src="avatarSrc ?? undefined" size="md" />
          <div class="user-chip__meta">
            <div class="user-chip__name">{{ auth.user?.displayName || '本地用户' }}</div>
            <div class="user-chip__sub">本地模式</div>
          </div>
          <button
            class="user-chip__more"
            type="button"
            aria-haspopup="menu"
            :aria-expanded="userMenuOpen"
            aria-label="用户菜单"
            @click="userMenuOpen = !userMenuOpen"
            @focus="userMenuOpen = true"
          >
            <WbIcon name="more" :size="16" />
          </button>

          <!-- 菜单挂在 user-chip 内部：移入菜单不算移出，mouseleave 不会误关 -->
          <div
            v-if="userMenuOpen"
            class="user-menu wb-glass"
            role="menu"
            @mouseenter="cancelUserMenuClose"
            @mouseleave="scheduleUserMenuClose"
          >
            <button class="user-menu__item" type="button" role="menuitem" @click="goProfile">
              <WbIcon name="edit" :size="15" />
              <span>修改个人信息</span>
            </button>
            <button class="user-menu__item" type="button" role="menuitem" @click="handleLogout">
              <WbIcon name="logout" :size="15" />
              <span>退出登录</span>
            </button>
          </div>
        </div>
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
            通知入口：悬停出预览菜单（最新几条），点击进通知中心。
            两种触发并存：WbPopover 的 hover 触发层不拦截内部按钮的 click ——
            「移入看看」与「点进去管」是两类意图，不该互相取代。
            未读时红点照旧，未读数写进 aria-label（红点对读屏软件不可见）。
          -->
          <WbPopover trigger="hover" placement="bottom-end" :width="320" @open="loadPreview">
            <template #trigger>
              <span class="bell">
                <WbIconButton
                  icon="bell"
                  :label="notification.unread > 0 ? `通知，${notification.unread} 条未读` : '通知'"
                  @click="gotoNotifications"
                />
                <i v-if="notification.unread > 0" class="bell__dot" />
              </span>
            </template>

            <div class="bell-panel">
              <div class="bell-panel__head">
                <span>通知</span>
                <span v-if="notification.unread > 0" class="bell-panel__count">
                  {{ notification.unread }} 条未读
                </span>
              </div>

              <!-- 首次打开无缓存时才显示加载态；有缓存时静默刷新，列表不闪 -->
              <div v-if="previewLoading" class="bell-panel__state">加载中…</div>
              <div v-else-if="previewItems.length === 0" class="bell-panel__state">暂无通知</div>
              <ul v-else class="bell-panel__list">
                <li v-for="item in previewItems" :key="item.id">
                  <button
                    class="bell-item"
                    :class="{ 'is-unread': !item.isRead }"
                    type="button"
                    @click="openPreviewItem(item)"
                  >
                    <span
                      class="bell-item__tile"
                      :style="{ background: NOTIFICATION_TYPE_VISUAL[item.type].gradient }"
                      aria-hidden="true"
                    >
                      <WbIcon :name="NOTIFICATION_TYPE_VISUAL[item.type].icon" :size="14" />
                    </span>
                    <span class="bell-item__text">
                      <span class="bell-item__title">{{ item.title }}</span>
                      <span class="bell-item__time">{{
                        notificationTimeLabel(item.createdAt)
                      }}</span>
                    </span>
                    <i v-if="!item.isRead" class="bell-item__dot" aria-hidden="true" />
                  </button>
                </li>
              </ul>

              <button class="bell-panel__all" type="button" @click="gotoNotifications">
                前往通知中心 →
              </button>
            </div>
          </WbPopover>

          <!--
            顶栏头像：移入即展开菜单（修改个人信息 / 退出登录）。
            WbDropdown 的触发包裹层承载 hover 事件，头像本身无需交互。
          -->
          <WbDropdown
            trigger="hover"
            placement="bottom-end"
            :items="USER_MENU_ITEMS"
            @select="onUserMenuSelect"
          >
            <template #trigger>
              <!-- 与左侧图标按钮（38px）视觉对齐：设计稿 .avatar 为 36px -->
              <WbAvatar
                :text="auth.user?.avatarText || 'X'"
                :src="avatarSrc ?? undefined"
                size="md"
              />
            </template>
          </WbDropdown>
        </div>
      </header>

      <main class="content">
        <!--
          锁定时**不渲染**当前视图（而不是只盖一层遮罩）：
          数据不再留在 DOM 里，路过的人即便扒开遮罩或查看源码也看不到内容。
          代价是解锁后视图会重新挂载并拉一次数据 —— 可接受：
          能触发锁定就意味着已闲置了十几分钟，页面上本就没有在途的编辑
          （笔记的自动保存是 800ms 防抖，早已落库）。
        -->
        <RouterView v-if="!autoLock.locked.value" />
      </main>
    </div>

    <!-- 命令面板（⌘K 全局搜索） -->
    <CommandPalette v-if="commandOpen" @close="commandOpen = false" />

    <!-- 无操作自动锁定。z-index 高于一切内容，挂在这里意味着登录页不会误锁 -->
    <LockOverlay
      v-if="autoLock.locked.value"
      :username="auth.user?.displayName || auth.user?.username"
      :avatar-src="avatarSrc"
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
  /* 默认值兜底给 Less 常量：变量缺失（如 SSR/测试挂载）时布局不塌 */
  width: var(--wb-sidebar-width, @sidebar-w);
  /* 设计稿 .sidebar：20px 14px —— 比卡片更宽松的呼吸感 */
  padding: 20px 14px;

  /* 抽屉态只需要圆右侧两角（左侧被窗口裁掉） */
  border-radius: 0 var(--wb-radius-lg) var(--wb-radius-lg) 0;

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
    /* 设计稿 .glass 的圆角是 r-lg（22px），不是 r-xl */
    border-radius: var(--wb-radius-lg);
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
  gap: 11px;
  padding: 2px 8px 18px;
}

.brand-logo {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 13px;
  background: var(--wb-gradient);
  color: var(--wb-color-on-primary);
  box-shadow:
    0 6px 16px var(--wb-glow),
    inset 0 1px 0 rgb(255 255 255 / 45%);
}

.brand-name {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.3px;
}
.brand-sub {
  font-size: 10.5px;
  color: var(--wb-color-text-3);
  letter-spacing: 1.5px;
}

/* 关闭按钮只在抽屉态出现 */
.brand-close {
  margin-left: auto;

  .bp-md({
    display: none;
  });
}

/* 导航本身的外观全在 WbNav 里；这里只负责它在侧栏中的占位与滚动。
   margin-top 6px 来自设计稿 .nav —— 品牌区与第一项之间的呼吸感。 */
.sidebar-nav {
  flex: 1;
  margin-top: 6px;
  overflow-y: auto;
}

.sidebar-foot {
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: @space-2;
}

/* 用户区是一块独立的玻璃小卡片（设计稿 .user-chip），
   不是裸的 flex 行 —— 有底、有边框、有内边距。
   relative 是为了承载三个点弹出的用户菜单。 */
.user-chip {
  position: relative;
  display: flex;
  align-items: center;
  gap: 11px;

  padding: 10px 11px;
  border-radius: 16px;

  background: linear-gradient(135deg, var(--wb-glass-hi), var(--wb-glass-lo));
  border: 1px solid var(--wb-glass-border-soft);

  min-width: 0;
}

/* 三个点：设计稿里常显（margin-left: auto + text-3 色） */
.user-chip__more {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  margin-left: auto;
  border-radius: 8px;

  color: var(--wb-color-text-3);
  cursor: pointer;

  transition:
    color @dur-fast @ease-out,
    background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
    background: color-mix(in srgb, var(--wb-color-text-3) 14%, transparent);
  }
}

/* 用户菜单：贴着侧栏底部，向上弹出 */
.user-menu {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 8px);
  z-index: @z-dropdown;

  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;

  border-radius: var(--wb-radius-md);
  animation: wb-fade-up @dur-fast @ease-out both;

  /* 悬停桥：透明地盖住菜单与用户区之间的 8px 间隙，
     鼠标直穿时指针仍落在 user-chip 后代上，mouseleave 不触发 */
  &::after {
    content: '';
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    height: 8px;
  }
}

.user-menu__item {
  display: flex;
  align-items: center;
  gap: 8px;

  height: 34px;
  padding: 0 10px;
  border-radius: @radius-sm;

  font-size: 13px;
  color: var(--wb-color-text-2);
  text-align: left;
  cursor: pointer;

  transition:
    color @dur-fast @ease-out,
    background @dur-fast @ease-out;

  .focus-ring();

  &:hover {
    color: var(--wb-color-danger);
    background: color-mix(in srgb, var(--wb-color-danger) 10%, transparent);
  }
}

.user-chip__meta {
  min-width: 0;
}
.user-chip__name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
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

/*
 * 桌面端窗口集成。
 *
 * 主窗口没有系统标题栏：macOS 是 `hiddenInset`，Windows 是 `hidden`。
 * 于是有两件事只能由页面负责：
 * 1. **拖动**：没有标题栏就没有系统拖动区，必须由页面声明 `-webkit-app-region: drag`；
 * 2. **避让窗口按钮**：macOS 的红黄绿三个点浮在内容之上；Windows 的自绘标题栏占顶部一条。
 *
 * 用 `data-wb-desktop` / `data-wb-platform` 而不是媒体查询：同一窗口宽度下，
 * 浏览器与桌面端的布局需求不同（浏览器没有这些按钮，也不该多出拖不动的区域）。
 */

/*
 * 拖动区 = 顶栏 + 侧栏品牌区。
 *
 * 无系统标题栏后，「标题栏」的职责由这两处共同承担：宽屏时窗口左上是
 * 品牌区、右上是顶栏；只给顶栏 drag 的话，抓着品牌区照样拖不动窗口。
 *
 * 可点元素必须排除：落在 drag 区里的按钮点不动，会变成「拖窗口」。
 */
html[data-wb-desktop] .topbar,
html[data-wb-desktop] .brand {
  -webkit-app-region: drag;

  /*
   * 可点元素必须排除：落在 drag 区里的元素收不到鼠标事件 ——
   * 表现为「鼠标移入没反应、点击变成拖窗口」。
   *
   * 这里**必须用 `:deep()`**：顶栏的按钮几乎都由子组件（WbIconButton 等）渲染，
   * 普通 scoped 选择器会带上本组件的属性选择器，只匹配得到本模板里的元素 ——
   * 子组件内部的 `<button>` 一个都匹配不到，于是全留在拖动区里点不动。
   */
  :deep(button),
  :deep(a),
  :deep(input),
  :deep([role='button']) {
    -webkit-app-region: no-drag;
  }
}

/*
 * 交互区域整体退出拖动区。
 *
 * 与上面的元素级兜底是两层保险：容器级不依赖「子组件内部渲染成什么元素」，
 * 新增一个头像 / 弹层 / 胶囊都不会再掉进同一个坑（`.topbar-actions` 里
 * 就装着头像、通知、配色与番茄胶囊，其中头像根本不是 button）。
 */
html[data-wb-desktop] .topbar-actions,
html[data-wb-desktop] .topbar-search,
html[data-wb-desktop] .brand-close {
  -webkit-app-region: no-drag;
}

/*
 * 顶部拖动条：覆盖交通灯所在的窗口顶边空白带。
 * `.shell` 的 padding 区不属于任何 drag 容器 —— 不补这一条，抓着窗口
 * 顶边就拖不动窗口。仅 darwin 有高度（= 交通灯带）；侧栏与顶栏卡片
 * 从 52px 起不会与它重叠，抽屉态的全高侧栏靠 z-index 盖过它。
 */
html[data-wb-desktop] .drag-strip {
  position: fixed;
  inset: 0 0 auto 0;
  z-index: 0;
  height: 0;
  -webkit-app-region: drag;
}

html[data-wb-platform='darwin'] .drag-strip {
  height: @traffic-light-space;
}

/*
 * 交通灯避让（darwin）。
 *
 * 红黄绿三个点占窗口左上约 78×38px，且浮在一切内容之上。只把品牌区
 * 文字下移是不够的 —— 侧栏玻璃卡片本身顶部还在 y=16px，灯照样压在
 * 卡片顶边上。正确做法是让 `.shell` 顶部整体让出这条带：侧栏与顶栏
 * 两块卡片一起下移到灯的下方，三个点悬浮在窗口背景上，不压任何内容。
 */
@traffic-light-space: 52px; /* 灯底 ~38px + 14px 呼吸 */

html[data-wb-platform='darwin'] .shell {
  padding-top: @traffic-light-space;
}

html[data-wb-platform='darwin'] .sidebar {
  /* 抽屉态（<md）侧栏是 fixed 全屏面板，不吃 shell 的 padding，单独让位：
     灯压在抽屉玻璃上，但内容从灯的下方开始 */
  padding-top: @traffic-light-space;

  .bp-md({
    /* 宽屏常驻侧栏随 shell 下移后，sticky 停靠位与高度必须同步修正：
       不改 top，滚动时侧栏会顶回交通灯下面；
       不改 height，底部会溢出窗口（顶部多让出的 36px） */
    top: @traffic-light-space;
    height: calc(100vh - @traffic-light-space - @space-4);
    padding-top: 20px;
  });
}

/*
 * Windows 自绘标题栏占顶部 32px（与 DesktopTitleBar.vue 同高）。
 * sticky 侧栏要同步下移并收短，否则滚动时会顶到按钮条下面。
 */
@win-titlebar-h: 32px;

html[data-wb-platform='win32'] .shell {
  padding-top: calc(@win-titlebar-h + @space-4);
}

html[data-wb-platform='win32'] .sidebar {
  padding-top: calc(@win-titlebar-h + @space-4);

  .bp-md({
    top: calc(@win-titlebar-h + @space-4);
    height: calc(100vh - @win-titlebar-h - @space-4 * 2);
    padding-top: 20px;
  });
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

/* ---------- 通知预览面板（悬停铃铛） ---------- */
.bell-panel {
  display: flex;
  flex-direction: column;
}

.bell-panel__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;

  padding: 6px 8px 9px;
  border-bottom: 1px solid var(--wb-glass-border-soft);

  font-size: 13px;
  font-weight: 600;
  color: var(--wb-color-text-1);
}

.bell-panel__count {
  font-size: 11px;
  font-weight: 400;
  color: var(--wb-color-text-3);
}

.bell-panel__state {
  padding: 22px 8px;

  font-size: 12px;
  color: var(--wb-color-text-3);
  text-align: center;
}

.bell-panel__list {
  max-height: 330px;
  padding: 5px 0;
  overflow-y: auto;
}

.bell-item {
  display: flex;
  align-items: center;
  gap: 9px;

  width: 100%;
  padding: 8px;
  border-radius: @radius-sm;

  font-size: 12.5px;
  text-align: left;
  cursor: pointer;

  .focus-ring();

  &:hover {
    background: color-mix(in srgb, var(--wb-color-text-3) 10%, transparent);
  }
}

.bell-item__tile {
  display: grid;
  place-items: center;
  flex: none;

  width: 28px;
  height: 28px;
  border-radius: @radius-sm;

  color: #fff;
}

.bell-item__text {
  display: flex;
  flex-direction: column;
  gap: 2px;

  flex: 1;
  min-width: 0;
}

.bell-item__title {
  overflow: hidden;

  white-space: nowrap;
  text-overflow: ellipsis;

  color: var(--wb-color-text-1);
}

/* 未读条目的标题加重：扫一眼就能分出新旧 */
.bell-item.is-unread .bell-item__title {
  font-weight: 600;
}

.bell-item__time {
  font-size: 11px;
  color: var(--wb-color-text-3);
}

.bell-item__dot {
  flex: none;

  width: 6px;
  height: 6px;
  border-radius: 50%;

  background: var(--wb-color-danger, var(--wb-color-warning));
}

.bell-panel__all {
  padding: 9px 8px 5px;
  border-top: 1px solid var(--wb-glass-border-soft);

  font-size: 12px;
  color: var(--wb-color-text-2);
  cursor: pointer;

  .focus-ring();

  &:hover {
    color: var(--wb-color-text-1);
  }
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
