import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';

/**
 * 路由表。
 *
 * 约定：每个视图用动态 import 切成独立 chunk；
 * `/dev/ui` 是组件预览页，**不需要登录**（它是设计系统的验收入口）。
 */
const routes: RouteRecordRaw[] = [
  {
    /**
     * 首次使用引导（创建本地账户）。
     *
     * public：此时库里一个用户都没有，要求登录才能进是自相矛盾的。
     * 未初始化时守卫会把**所有**其他路由都重定向到这里。
     */
    path: '/setup',
    name: 'setup',
    component: () => import('../views/SetupView.vue'),
    meta: { public: true, title: '初始化' },
  },
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/LoginView.vue'),
    meta: { public: true, title: '登录' },
  },
  {
    path: '/',
    component: () => import('../layouts/DefaultLayout.vue'),
    children: [
      {
        path: '',
        redirect: '/dashboard',
      },
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('../views/DashboardView.vue'),
        meta: { title: '仪表盘' },
      },
      {
        path: 'todos',
        name: 'todos',
        component: () => import('../views/TodosView.vue'),
        meta: { title: '待办事项' },
      },
      {
        // `?id=` 用于从命令面板直接打开某一篇：[`⌘K` → 输入 → Enter]
        path: 'notes',
        name: 'notes',
        component: () => import('../views/NotesView.vue'),
        meta: { title: '笔记文档' },
      },
      {
        path: 'bookmarks',
        name: 'bookmarks',
        component: () => import('../views/BookmarksView.vue'),
        meta: { title: '收藏夹' },
      },
      {
        path: 'ai',
        name: 'ai',
        component: () => import('../views/AiView.vue'),
        meta: { title: 'AI 助手' },
      },
      {
        path: 'notifications',
        name: 'notifications',
        component: () => import('../views/NotificationsView.vue'),
        meta: { title: '通知中心' },
      },
      {
        path: 'stats',
        name: 'stats',
        component: () => import('../views/StatsView.vue'),
        meta: { title: '数据看板' },
      },
      {
        path: 'tools',
        name: 'tools',
        component: () => import('../views/ToolsView.vue'),
        meta: { title: '工具箱' },
      },
      {
        path: 'settings',
        name: 'settings',
        component: () => import('../views/SettingsView.vue'),
        meta: { title: '设置' },
      },
      {
        path: 'pomodoro',
        name: 'pomodoro',
        component: () => import('../views/PomodoroView.vue'),
        meta: { title: '番茄钟' },
      },
      {
        path: 'mood',
        name: 'mood',
        component: () => import('../views/MoodView.vue'),
        meta: { title: '今日心情' },
      },
      {
        path: 'schedule',
        name: 'schedule',
        component: () => import('../views/ScheduleView.vue'),
        meta: { title: '日程' },
      },
      {
        path: 'almanac',
        name: 'almanac',
        component: () => import('../views/AlmanacView.vue'),
        meta: { title: '万年历' },
      },
      {
        path: 'password',
        name: 'password',
        component: () => import('../views/PasswordView.vue'),
        meta: { title: '密码管理器' },
      },
      {
        path: 'files',
        name: 'files',
        component: () => import('../views/FilesView.vue'),
        meta: { title: '文件管理' },
      },
      {
        path: 'dev/ui',
        name: 'dev-ui',
        component: () => import('../views/DevUiView.vue'),
        meta: { public: true, title: '组件预览' },
      },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/dashboard',
  },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});

/**
 * 全局前置守卫：初始化引导 → 拦截未登录访问。
 *
 * 顺序很重要，共三层：
 * 1. **先探初始化状态**：空库时 `/auth/me` 必然 401，若直接按登录态判断，
 *    用户会被送到登录页对着「密码怎么都不对」发懵，而真正该做的是先建账户；
 * 2. 再探登录态（`ready` 标记只探一次，避免每次跳转都打一次 `/auth/me`）；
 * 3. 最后拉设置 —— 抢跑会拿到 401。
 */
router.beforeEach(async (to) => {
  const auth = useAuthStore();
  const settings = useSettingsStore();

  if (auth.setupRequired === null) {
    await auth.fetchSetupStatus();
  }

  // 未初始化：除初始化页外一律引导过去（含 /dev/ui —— 首次使用的第一件事就是建账户）
  if (auth.setupRequired) {
    return to.name === 'setup' ? true : { name: 'setup' };
  }

  // 已初始化：登录态必须在处理 /setup 重定向**之前**探明，
  // 否则「已登录用户访问 /setup」会因为 ready 还是 false 而被误送到登录页
  if (!auth.ready) {
    await auth.fetchMe();
  }

  // 已初始化后再访问初始化页没有意义：按登录态送到首页或登录页
  if (to.name === 'setup') {
    return auth.isAuthenticated ? { name: 'dashboard' } : { name: 'login' };
  }

  if (!to.meta.public && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }

  // 已登录时访问登录页直接回首页
  if (to.name === 'login' && auth.isAuthenticated) {
    return { name: 'dashboard' };
  }

  // 已登录但设置还没加载过 → 补一次（失败不阻断，本地外观仍可用）
  if (auth.isAuthenticated && !settings.loaded) {
    await settings.load();
  }

  return true;
});

/** 切换视图时同步页面标题 */
router.afterEach((to) => {
  const title = to.meta.title as string | undefined;
  document.title = title ? `${title} · 夕梦工作助手` : '夕梦工作助手';
});
