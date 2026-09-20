/**
 * 自动锁定状态的持久化。
 *
 * 为什么必须落盘：锁定状态原本只在内存里，**刷新页面就没了** ——
 * 而刷新是最容易做到的操作（F5 / Ctrl+R），等于锁形同虚设：
 * 「离开工位时自动锁屏」这件事就没有意义了。
 *
 * 为什么用 localStorage 而不是 sessionStorage：
 * - 多标签页可同步（`storage` 事件只在其它标签页改动时触发）；
 * - 勾了「记住我」时关掉浏览器再回来会话仍在，人既然离开过，
 *   就应该要求解锁，而不是免密进入。
 *
 * 会话失效（登出 / Cookie 过期）后这个标记必须清掉，否则重新登录会立刻被锁 ——
 * 清除点见 `stores/auth.ts` 的登录与初始化成功分支。
 */

/** 锁定标记的存储键（`storage` 事件也要按它过滤） */
export const LOCK_STORAGE_KEY = 'wb.locked';

/**
 * 读取是否处于锁定态。
 *
 * @returns 是否需要解锁
 */
export function isLockedPersisted(): boolean {
  try {
    return window.localStorage.getItem(LOCK_STORAGE_KEY) === '1';
  } catch {
    // 隐私模式等禁用了 localStorage：退化为「不锁定」。
    // 这里刻意不抛错 —— 存储不可用不该让整个界面崩掉。
    return false;
  }
}

/** 标记为已锁定 */
export function persistLock(): void {
  try {
    window.localStorage.setItem(LOCK_STORAGE_KEY, '1');
  } catch {
    // 忽略：退化为「仅本次会话内锁定」，其它功能不受影响
  }
}

/** 清除锁定标记（解锁成功、登出、重新登录时调用） */
export function clearPersistedLock(): void {
  try {
    window.localStorage.removeItem(LOCK_STORAGE_KEY);
  } catch {
    // 忽略
  }
}
