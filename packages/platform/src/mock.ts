import type { PickedFile, PlatformAdapter } from './types';

/** Mock 适配器记录下的调用，供测试断言 */
export interface MockPlatformLog {
  /** 通知调用记录 */
  notifications: Array<{ title: string; body: string; silent?: boolean }>;
  /** 剪贴板写入记录 */
  clipboardWrites: string[];
  /** 托盘角标调用记录 */
  trayBadges: number[];
  /** 落盘日志记录 */
  logs: Array<{ level: string; message: string; meta?: unknown }>;
}

/** Mock 适配器的返回值 */
export interface MockPlatform extends PlatformAdapter {
  /** 调用记录 */
  readonly log: MockPlatformLog;
  /** 预置的「选择文件」返回结果 */
  mockedPickedFiles: PickedFile[];
  /** 预置的剪贴板读取内容 */
  mockedClipboard: string;
  /** 重置全部记录与预置值 */
  reset(): void;
}

/**
 * 测试用平台适配器。
 *
 * 存在的意义：测试里不必再 mock 一堆浏览器 API（Notification / clipboard / URL.createObjectURL…），
 * 只要注入这个实现，断言它对适配器的调用即可。
 *
 * @returns Mock 平台适配器
 */
export function createMockPlatform(): MockPlatform {
  const log: MockPlatformLog = {
    notifications: [],
    clipboardWrites: [],
    trayBadges: [],
    logs: [],
  };

  const adapter: MockPlatform = {
    kind: 'web',
    log,
    mockedPickedFiles: [],
    mockedClipboard: '',

    async notify(payload) {
      log.notifications.push(payload);
    },

    async requestNotifyPermission() {
      return 'granted';
    },

    async pickFile() {
      return adapter.mockedPickedFiles;
    },

    async saveFile() {
      return { canceled: false, path: '/tmp/mock' };
    },

    clipboard: {
      async read() {
        return adapter.mockedClipboard;
      },
      async write(text) {
        log.clipboardWrites.push(text);
      },
    },

    window: {
      available: true,
      async setAlwaysOnTop() {
        /* no-op */
      },
      async minimizeToTray() {
        /* no-op */
      },
      async minimize() {
        /* no-op */
      },
      async toggleMaximize() {
        return false;
      },
      async isMaximized() {
        return false;
      },
      onMaximizedChange() {
        return () => {
          /* no-op */
        };
      },
      async close() {
        /* no-op */
      },
      async setTrayBadge(count) {
        log.trayBadges.push(count);
      },
    },

    async setAutoLaunch() {
      /* no-op */
    },

    async writeLog(entry) {
      log.logs.push(entry);
    },

    reset() {
      log.notifications.length = 0;
      log.clipboardWrites.length = 0;
      log.trayBadges.length = 0;
      log.logs.length = 0;
      adapter.mockedPickedFiles = [];
      adapter.mockedClipboard = '';
    },
  };

  return adapter;
}
