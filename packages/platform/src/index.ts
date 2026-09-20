import type { PlatformAdapter } from './types';

export type { PlatformAdapter, PickedFile } from './types';
export { createDesktopAdapter, hasDesktopWindowBridge } from './desktop';
export { createWebAdapter } from './web';
export { createMockPlatform, type MockPlatform, type MockPlatformLog } from './mock';

/**
 * 当前平台适配器。
 *
 * 用「模块级注入」而不是 Vue 的 provide/inject：
 * 适配器可能被 store、路由守卫、纯函数等非组件上下文使用，
 * 而 provide/inject 只能在组件树内工作。
 */
let current: PlatformAdapter | null = null;

/**
 * 注入平台适配器（应用启动时调用一次）。
 *
 * @param adapter 适配器实例（Web 用 createWebAdapter()，测试用 createMockPlatform()）
 */
export function setPlatform(adapter: PlatformAdapter): void {
  current = adapter;
}

/**
 * 取得当前平台适配器。
 *
 * 业务与组件**必须**通过它访问通知 / 文件对话框 / 剪贴板 / 窗口能力，
 * 不要直接调 `window.Notification` 或 `input[type=file]` —— 否则桌面端会失效。
 *
 * @returns 当前平台适配器
 * @throws 未注入适配器时抛出（属于启动流程写错的早期错误，应当立刻暴露）
 */
export function getPlatform(): PlatformAdapter {
  if (!current) {
    throw new Error('平台适配器尚未注入，请在应用入口调用 setPlatform()');
  }
  return current;
}
