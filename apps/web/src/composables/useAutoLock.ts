import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ApiError, api } from '../api/client';
import { ERROR_CODES } from '@workbench/shared';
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
      locked.value = true;
      timer = null;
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
    await router.replace({ name: 'login' });
  }

  // 阈值变化（如用户在设置里改了锁定时长）立即生效
  watch(autoLockMinutes, () => schedule());

  onMounted(() => {
    for (const type of IDLE_EVENTS) {
      window.addEventListener(type, onActivity, { passive: true });
    }
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    schedule();
  });

  onBeforeUnmount(() => {
    for (const type of IDLE_EVENTS) {
      window.removeEventListener(type, onActivity);
    }
    window.removeEventListener('mousemove', onMouseMove);
    clearTimer();
  });

  return { locked, unlocking, unlockError, sessionExpired, unlock, signOut };
}
