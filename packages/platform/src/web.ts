import type { PickedFile, PlatformAdapter } from './types';

/**
 * Web 端平台适配器（浏览器 API 实现）。
 *
 * 已知限制（这些正是桌面端要解决的问题）：
 * - `notify`：页面在后台时，浏览器可能节流甚至不显示通知；
 * - `pickFile`：受沙箱限制，拿不到真实磁盘路径；
 * - `window`：浏览器没有窗口控制能力，全部为 no-op。
 *
 * @returns Web 平台适配器实例
 */
export function createWebAdapter(): PlatformAdapter {
  return {
    kind: 'web',

    async notify({ title, body, silent }) {
      if (typeof Notification === 'undefined') return;
      if (Notification.permission !== 'granted') return;
      new Notification(title, { body, silent });
    },

    async requestNotifyPermission() {
      if (typeof Notification === 'undefined') return 'denied';
      if (Notification.permission === 'granted') return 'granted';
      return Notification.requestPermission();
    },

    async pickFile(options) {
      return new Promise<PickedFile[]>((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = options?.multiple ?? false;
        if (options?.accept) input.accept = options.accept;

        // 用户取消时不会触发 change，靠 window 的 focus 事件兜底 resolve 空数组，
        // 否则这个 Promise 会永远挂起，调用处的 loading 状态无法恢复
        const cleanup = (): void => {
          window.removeEventListener('focus', onFocus);
          input.remove();
        };
        const onFocus = (): void => {
          window.setTimeout(() => {
            cleanup();
            resolve([]);
          }, 300);
        };

        input.addEventListener('change', () => {
          const files = Array.from(input.files ?? []);
          cleanup();
          resolve(files.map((file) => ({ name: file.name, file })));
        });

        window.addEventListener('focus', onFocus, { once: true });
        input.click();
      });
    },

    async saveFile({ name, data }) {
      const blob = typeof data === 'string' ? new Blob([data], { type: 'text/plain' }) : data;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      // 立即 revoke 会让部分浏览器来不及下载，延后释放
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return { canceled: false };
    },

    clipboard: {
      async read() {
        if (!navigator.clipboard) return '';
        return navigator.clipboard.readText();
      },
      async write(text) {
        if (!navigator.clipboard) return;
        await navigator.clipboard.writeText(text);
      },
    },

    window: {
      available: false,
      async setAlwaysOnTop() {
        /* Web 端无此能力 */
      },
      async minimizeToTray() {
        /* Web 端无此能力 */
      },
      async minimize() {
        /* Web 端无此能力 */
      },
      async toggleMaximize() {
        return false;
      },
      async isMaximized() {
        return false;
      },
      onMaximizedChange() {
        return () => {
          /* Web 端无此能力 */
        };
      },
      async close() {
        /* Web 端无此能力 */
      },
      async setTrayBadge() {
        /* Web 端无此能力 */
      },
    },

    writeLog(entry) {
      const method = entry.level === 'error' ? console.error : console.info;
      method(`[${entry.level}] ${entry.message}`, entry.meta ?? '');
      return Promise.resolve();
    },
  };
}
