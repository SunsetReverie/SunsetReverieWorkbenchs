import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError, api } from '../api/client';
import { ERROR_CODES } from '@workbench/shared';
import {
  LOCK_STORAGE_KEY,
  clearPersistedLock,
  isLockedPersisted,
  persistLock,
} from '../lib/lock-storage';
import { useAuthStore } from '../stores/auth';
import { useSettingsStore } from '../stores/settings';

/**
 * 视为「用户活动」的事件。
 *
 * mousemove 单独处理：它触发频率极高（每秒几十次），
 * 若与其它事件同等对待，光标轻轻一晃就是几十次 handler 调用。
 */
const IDLE_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** mousemove 的节流间隔 —— 3 秒内的移动只算一次活动 */
const MOUSEMOVE_THROTTLE_MS = 3000;

/**
 * 无操作自动锁定。
 *
 * 行为约定：
 * - `security.autoLockMinutes` 为 `0` 表示「从不」，完全不起计时器；
 * - **锁定期间的活动不重置计时** —— 否则遮罩上的任何点击都会把锁定状态
 *   永久续期，用户永远等不到（也更谈不上）解锁；
 * - 解锁成功后立即重新计时；
 * - 若解锁时发现会话已失效（锁屏期间 Cookie 过期），锁屏已无法自救，
   直接登出并回登录页 —— 让用户对着一个永远解不开的锁反复输密码是体验灾难。
 *
 * 只在已登录区域挂载（`DefaultLayout`），因此登录页不会误锁。
 */
export function useAutoLock() {
  const router = useRouter();
  const settings = useSettingsStore();
  const auth = useAuthStore();

  /** 是否处于锁定状态 */
  const locked = ref(false);
  /** 正在校验解锁密码 */
  const unlocking = ref(false);
  /** 解锁失败的原因（区分「密码不对」与「会话失效」由错误码承担，见 errors.ts） */
  const unlockError = ref<string | null>(null);
  /** 锁屏期间会话已失效（此时应引导重新登录而不是继续输密码） */
  const sessionExpired = ref(false);

  /** 锁定计时器 */
  let timer: number | null = null;
  /** mousemove 节流标记 */
  let lastMoveAt = 0;

  /** 锁定阈值（分钟）；设置未加载完成时按默认 15 分钟算，宁可多锁不可不锁 */
  const autoLockMinutes = computed(() => settings.data?.['security.autoLockMinutes'] ?? 15);

  /** 清除计时器 */
  function clearTimer(): void {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  }

  /**
   * 进入锁定态。
   *
   * 收成单一入口是为了「内存 ref 与持久化标记一起改」——
   * 分开写迟早出现「ref 锁了但没落盘」（刷新即解除）或反之（刷新后莫名锁着）。
   */
  function lock(): void {
    if (locked.value) return;
    locked.value = true;
    persistLock();
    clearTimer();
  }

  /**
   * 重新安排锁定计时。
   *
   * 锁定期间**不**安排 —— 这是本函数最关键的一行：
   * 如果锁定后仍然续期，用户在锁屏上的任何输入都会把解锁时机推得更远。
   */
  function schedule(): void {
    clearTimer();
    if (locked.value) return;
    const ms = autoLockMinutes.value * 60_000;
    if (ms <= 0) return; // 0 = 从不锁定
    timer = window.setTimeout(() => {
      timer = null;
      lock();
    }, ms);
  }

  /** 用户活动：锁定中不响应，未锁定则重置计时 */
  function onActivity(): void {
    if (locked.value) return;
    schedule();
  }

  /**
   * mousemove 专用处理（带节流）。
   *
   * @param event 鼠标事件
   */
  function onMouseMove(event: MouseEvent): void {
    const now = Date.now();
    if (now - lastMoveAt < MOUSEMOVE_THROTTLE_MS) return;
    lastMoveAt = now;
    void event;
    onActivity();
  }

  /**
   * 尝试解锁。
   *
   * @param password 密码
   * @returns 是否解锁成功
   */
  async function unlock(password: string): Promise<boolean> {
    if (!password) {
      unlockError.value = '请输入密码';
      return false;
    }

    unlocking.value = true;
    unlockError.value = null;
    try {
      await api.post('/auth/unlock', { password });
      locked.value = false;
      clearPersistedLock();
      sessionExpired.value = false;
      schedule();
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === ERROR_CODES.INVALID_PASSWORD) {
        unlockError.value = '密码不正确';
      } else if (err instanceof ApiError && err.isUnauthorized) {
        // 会话已失效：锁屏无法自救，标记后由界面引导重新登录
        sessionExpired.value = true;
        unlockError.value = err.message;
      } else {
        unlockError.value = err instanceof Error ? err.message : '解锁失败，请重试';
      }
      return false;
    } finally {
      unlocking.value = false;
    }
  }

  /** 放弃解锁，登出并回登录页 */
  async function signOut(): Promise<void> {
    await auth.logout();
    locked.value = false;
    // 标记必须清掉：否则重新登录后会立刻被上一次的锁定态扣住
    clearPersistedLock();
    await router.replace({ name: 'login' });
  }

  /**
   * 其它标签页改了锁定态 → 本标签同步。
   *
   * `storage` 事件只在**其它**标签页写入时触发，正合此用：
   * 一个标签锁定/解锁后，其余标签不会各自停留在不同状态。
   *
   * @param event 存储事件（按 key 过滤，避免响应无关的键）
   */
  function onStorage(event: StorageEvent): void {
    if (event.key !== LOCK_STORAGE_KEY) return;

    if (isLockedPersisted()) {
      locked.value = true;
      clearTimer();
      return;
    }
    // 另一个标签解锁了：本标签跟着解锁并重新计时
    if (locked.value) {
      locked.value = false;
      sessionExpired.value = false;
      schedule();
    }
  }

  // 阈值变化（如用户在设置里改了锁定时长）立即生效
  watch(autoLockMinutes, () => schedule());

  onMounted(() => {
    for (const type of IDLE_EVENTS) {
      window.addEventListener(type, onActivity, { passive: true });
    }
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('storage', onStorage);

    /**
     * 恢复锁定态。
     *
     * 这一步是「刷新不解锁」的关键：锁定标记是持久化的，
     * 刷新后必须**先看标记**再决定要不要起计时器 ——
     * 否则刷新等同于一次免费解锁。
     */
    if (isLockedPersisted()) {
      locked.value = true;
    } else {
      schedule();
    }
  });

  onBeforeUnmount(() => {
    for (const type of IDLE_EVENTS) {
      window.removeEventListener(type, onActivity);
    }
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('storage', onStorage);
    clearTimer();
  });

  return { locked, unlocking, unlockError, sessionExpired, unlock, signOut };
}
