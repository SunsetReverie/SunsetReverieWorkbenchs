import type { PlatformAdapter } from './types';
import { createWebAdapter } from './web';

/**
 * 桌面端（Electron）适配器。
 *
 * 与 Web 适配器的关系是**叠加而非重写**：文件选择、剪贴板等沿用 Web 实现 ——
 * 远程模式下服务端本来就碰不到本机文件，「先下载到本地再落盘」是两端一致的语义；
 * 只替换桌面端真正独有能力：系统通知与窗口控制（托盘）。
 *
 * 本文件**不引 electron**：它跑在渲染进程里，能力经 preload 暴露的桥接对象调用。
 * 引 electron 会让这个包在浏览器构建里直接崩（与 `web.ts` 不引 Node API 同理）。
 */

/** preload 暴露的桌面桥接（实现见 `apps/desktop/src/preload.ts`） */
interface DesktopBridge {
  window: {
    setAlwaysOnTop(on: boolean): Promise<void>;
    minimizeToTray(): Promise<void>;
    minimize(): Promise<void>;
    toggleMaximize(): Promise<boolean>;
    isMaximized(): Promise<boolean>;
    onMaximizedChange(callback: (maximized: boolean) => void): () => void;
    close(): Promise<void>;
    setTrayBadge(count: number): Promise<void>;
    setKeepAlive(on: boolean): Promise<void>;
  };
  notify(payload: { title: string; body: string; silent?: boolean }): Promise<void>;
}

/**
 * 读取桌面桥接。
 *
 * @returns 桥接对象；浏览器环境返回 null
 */
function readBridge(): DesktopBridge | null {
  const candidate = (globalThis as { __WORKBENCH_DESKTOP__?: Partial<DesktopBridge> })
    .__WORKBENCH_DESKTOP__;

  // 光有对象不算数：必须确认窗口与通知能力真的在，否则会静默变成 no-op
  if (!candidate?.window || typeof candidate.notify !== 'function') return null;
  return candidate as DesktopBridge;
}

/**
 * 当前是否运行在桌面端。
 *
 * 判据是「窗口桥接可用」而不是某个环境变量：能力在不在，比声明自己是哪种形态更可靠。
 *
 * @returns 是否具备桌面端窗口能力
 */
export function hasDesktopWindowBridge(): boolean {
  return readBridge() !== null;
}

/**
 * 创建桌面端适配器。
 *
 * @returns 平台适配器；桥接缺失时退化为 Web 行为（宁可降级也不要崩）
 */
export function createDesktopAdapter(): PlatformAdapter {
  const web = createWebAdapter();
  const bridge = readBridge();

  if (!bridge) return web;

  return {
    ...web,
    kind: 'desktop',

    notify: async (payload) => {
      await bridge.notify(payload);
    },

    // 桌面端无需申请权限：通知由主进程直接发出，恒为 granted
    requestNotifyPermission: async () => 'granted',

    window: {
      available: true,

      setAlwaysOnTop: async (on) => {
        await bridge.window.setAlwaysOnTop(on);
      },

      minimizeToTray: async () => {
        await bridge.window.minimizeToTray();
      },

      minimize: async () => {
        await bridge.window.minimize();
      },

      toggleMaximize: async () => bridge.window.toggleMaximize(),

      isMaximized: async () => bridge.window.isMaximized(),

      onMaximizedChange: (callback) => bridge.window.onMaximizedChange(callback),

      close: async () => {
        await bridge.window.close();
      },

      setTrayBadge: async (count) => {
        await bridge.window.setTrayBadge(count);
      },

      setKeepAlive: async (on) => {
        await bridge.window.setKeepAlive(on);
      },
    },
  };
}
