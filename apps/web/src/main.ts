import { createApp } from 'vue';
import { createPinia } from 'pinia';
import {
  createDesktopAdapter,
  createWebAdapter,
  hasDesktopWindowBridge,
  setPlatform,
} from '@workbench/platform';

// 样式只引一个入口：L2 令牌 + reset + 背景层 + 全局覆盖都在里面。
// L1（tokens.less）与 mixins 由 vite.config.ts 的 additionalData 自动注入到每个组件样式块。
import '@workbench/ui/styles/index.less';

import App from './App.vue';
import { initDesktopBridge } from './lib/desktop-bridge';
import { router } from './router';

/**
 * 启动流程。
 *
 * 桌面端必须**先注入凭据再挂载**：首个请求（路由守卫里的登录态探测）
 * 就得带上 Bearer，否则会先闪一下登录页 —— 而用户其实并未登出。
 *
 * 刻意不用顶层 await：构建目标较低时它会被改写，行为不再是「等完再往下」。
 * 包一层 async 函数语义明确，也不依赖打包器的目标配置。
 */
/**
 * 标记运行环境（供样式使用）。
 *
 * 桌面端有三个布局差异必须由页面处理：窗口拖动（`-webkit-app-region`）、
 * macOS 交通灯避让与 Windows 自绘标题栏留白，见 `DefaultLayout.vue` 的样式。
 *
 * 写成 data 属性而不是 CSS 变量：它描述的是**环境**，不是样式值 ——
 * 具体留多少像素属于布局决策，应该留在样式文件里。
 */
function markRuntime(): void {
  const platform = (globalThis as { __WORKBENCH_PLATFORM__?: string }).__WORKBENCH_PLATFORM__;
  if (typeof platform !== 'string' || platform === '') return;

  document.documentElement.dataset.wbDesktop = 'true';
  document.documentElement.dataset.wbPlatform = platform;
}

async function bootstrap(): Promise<void> {
  markRuntime();

  // 浏览器形态下这是空操作（不存在 preload 桥接）
  await initDesktopBridge();

  // 注入平台适配器：必须在挂载之前，否则任何用到平台能力的组件都会抛错。
  // 判据取「窗口桥接是否可用」而不是是否在 Electron 里 —— 能力在不在，
  // 比进程自称是什么形态更可靠；旧版 preload 也会自然落回 Web 实现。
  setPlatform(hasDesktopWindowBridge() ? createDesktopAdapter() : createWebAdapter());

  const app = createApp(App);

  app.use(createPinia());
  app.use(router);

  app.mount('#app');
}

void bootstrap();
