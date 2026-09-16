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
 * 全局前置守卫：拦截未登录访问。
 *
 * 只探一次登录态（`ready` 标记），避免每次跳转都打一次 `/auth/me`；
 * 登录成功后再拉一次服务端设置，用它的外观覆盖本地默认值。
 *
 * 顺序很重要：**先确认登录态，再拉设置** —— 抢跑会拿到 401。
 */
router.beforeEach(async (to) => {
  const auth = useAuthStore();
  const settings = useSettingsStore();

  if (!auth.ready) {
    await auth.fetchMe();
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
  document.title = title ? `${title} · 我的工作台` : '我的工作台';
});
