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
async function bootstrap(): Promise<void> {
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
