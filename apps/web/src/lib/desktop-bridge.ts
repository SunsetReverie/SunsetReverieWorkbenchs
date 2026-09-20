import { configureClientAuth, currentAuthToken, setAuthExpiredHandler } from '../api/client';

/**
 * 桌面端（Electron）桥接。
 *
 * 桌面端连远程后台时是**跨源**，认证走 `Authorization: Bearer`
 * （决策与理由见 PLAN §3.6.2）。这里负责把 preload 暴露的能力
 * 接到 `api/client.ts` 的凭据注入上：
 *
 * - 启动时：从主进程的 `safeStorage` 取回 token 并接上；
 * - 登录后：把服务端下发的 token 存回主进程；
 * - 401 时：清掉主进程里那份，让界面回到登录页。
 *
 * 浏览器下 `window.__WORKBENCH_DESKTOP__` 不存在，所有函数直接返回 ——
 * 因此**对 Web 形态零影响**（连分支都只走一次判断）。
 */

/** preload 是否暴露了桌面端桥接 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && window.__WORKBENCH_DESKTOP__ !== undefined;
}

/**
 * 启动时初始化桌面端凭据。
 *
 * **必须在首个 API 请求之前调用**（`main.ts` 里在挂载应用前 await）：
 * 否则首个请求会既没有 Cookie 也没有 Bearer，直接 401，
 * 表现为「桌面端打开就是登录页，但其实已经有会话」。
 *
 * @returns 无
 */
export async function initDesktopBridge(): Promise<void> {
  const bridge = window.__WORKBENCH_DESKTOP__;
  if (!bridge) return;

  // 声明桌面端身份：服务端据此在登录响应里下发 token
  configureClientAuth({ desktop: true, token: null });

  // token 失效时同步清掉持久化的那份
  setAuthExpiredHandler(() => {
    void bridge.clearToken();
  });

  try {
    configureClientAuth({ token: await bridge.getToken() });
  } catch {
    // 取不到（首次运行、加密不可用等）按未登录处理：用户会看到登录页，
    // 这条路本身是通顺的，不需要把界面弄成错误态
    configureClientAuth({ token: null });
  }
}

/**
 * 保存服务端下发的会话 token（仅桌面端）。
 *
 * 登录响应里带 `token` 才说明是桌面端形态；浏览器端永远不下发，
 * 因此这里顺带做了「是不是桌面端」的判断，调用点不必重复判断。
 *
 * @param token 服务端下发的 token（可能为 undefined）
 */
export async function persistDesktopToken(token: string | undefined): Promise<void> {
  const bridge = window.__WORKBENCH_DESKTOP__;
  if (!bridge || !token) return;

  configureClientAuth({ token });
  await bridge.setToken(token);
}

/**
 * 清除桌面端会话 token（登出时调用）。
 *
 * @returns 无
 */
export async function clearDesktopToken(): Promise<void> {
  const bridge = window.__WORKBENCH_DESKTOP__;
  if (!bridge) return;

  configureClientAuth({ token: null });
  await bridge.clearToken();
}

/**
 * 当前 token（供调试与测试观察状态）。
 *
 * @returns token；未登录或浏览器形态下为 null
 */
export function peekDesktopToken(): string | null {
  return currentAuthToken();
}
