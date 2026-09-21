import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { CurrentUser } from '@workbench/shared';
import { absoluteUrl, api, ApiError } from '../api/client';
import { clearDesktopToken, persistDesktopToken } from '../lib/desktop-bridge';
import { clearPersistedLock } from '../lib/lock-storage';

/**
 * 登录态。
 *
 * 单用户模式：只有「已登录 / 未登录」两种状态，没有角色与权限。
 * 会话本身在 httpOnly Cookie 里，前端拿不到也不该拿 ——
 * 这里只缓存用户信息与一个布尔标记。
 */
export const useAuthStore = defineStore('auth', () => {
  /** 当前用户；null 表示未登录 */
  const user = ref<CurrentUser | null>(null);
  /** 是否已完成一次登录态探测（避免路由守卫反复请求） */
  const ready = ref(false);
  /** 正在登录中 */
  const pending = ref(false);
  /** 最近一次登录错误信息 */
  const error = ref<string | null>(null);
  /**
   * 是否尚未初始化本地账户（无用户）。
   * `null` = 还没探测过 —— 守卫据此决定要不要先探一次。
   */
  const setupRequired = ref<boolean | null>(null);
  /**
   * 后端不可达（探测或请求时连不上服务）。
   *
   * 与「未初始化」「密码错误」是三码事：服务没起来时页面必须把原因
   * 说在明面上，而不是让用户对着登录框猜密码。
   */
  const backendUnreachable = ref(false);
  /** 正在提交初始化 */
  const setupPending = ref(false);

  /** 是否已登录 */
  const isAuthenticated = computed(() => user.value !== null);

  /**
   * 写入当前用户（所有赋值都走这里）。
   *
   * 存在的理由：后端返回的 `avatarUrl` 是**根相对地址**（`/api/v1/auth/avatar?v=…`）。
   * 浏览器下同源可直接用；而桌面端「远程服务」形态下必须先补上远程 origin，
   * 否则头像会去请求本机。收成单一入口就不必让每个使用处各补一次 ——
   * 分散补的地方一多，新增一处忘了补就会表现为「桌面端头像莫名其妙不显示」。
   *
   * @param next 用户信息；null 表示未登录
   */
  function setUser(next: CurrentUser | null): void {
    user.value =
      next && next.avatarUrl ? { ...next, avatarUrl: absoluteUrl(next.avatarUrl) } : next;
  }

  /**
   * 探测初始化状态。
   *
   * 必须与 `fetchMe` 分开、且在它**之前**调用：空库时 `/auth/me` 必然 401，
   * 只看登录态的话用户会被送到登录页，然后对着「密码怎么都不对」发懵 ——
   * 而真正该做的是先创建一个账户。
   *
   * @returns 是否需要先完成初始化
   */
  async function fetchSetupStatus(): Promise<boolean> {
    try {
      const status = await api.get<{ initialized: boolean }>('/auth/setup');
      setupRequired.value = !status.initialized;
      backendUnreachable.value = false;
    } catch (err) {
      // 探测失败按「已初始化」处理：一次网络抖动不该把人永远锁在初始化页。
      // 但「服务根本连不上」必须显式标出来 —— 静默降级到登录页的话，
      // 用户只会对着「密码怎么都不对」发懵，而真实原因是服务没起来。
      backendUnreachable.value = err instanceof ApiError && err.status === 0;
      setupRequired.value = false;
    }
    return setupRequired.value;
  }

  /**
   * 完成首次初始化（创建账户，成功后即为登录态）。
   *
   * @param input 显示名称与密码
   * @returns 是否成功；失败原因见 `error`
   */
  async function setup(input: { displayName: string; password: string }): Promise<boolean> {
    setupPending.value = true;
    error.value = null;
    try {
      const result = await api.post<{
        user: CurrentUser;
        expiresAt: number;
        token?: string;
      }>('/auth/setup', input);
      setUser(result.user);
      setupRequired.value = false;
      // 新账户不该继承任何锁定态（正常情况下也不存在，见 login 的说明）
      clearPersistedLock();
      // 桌面端：把会话 token 存进主进程（浏览器端服务端不下发，这里是空操作）
      await persistDesktopToken(result.token);
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : '初始化失败';
      return false;
    } finally {
      setupPending.value = false;
      ready.value = true;
    }
  }

  /**
   * 探测当前登录态（应用启动与路由跳转时调用）。
   *
   * 未登录时后端返回 401 / 1001，这里当作正常结果处理（不抛错），
   * 否则控制台会被 401 刷屏。
   */
  async function fetchMe(): Promise<void> {
    try {
      setUser(await api.get<CurrentUser>('/auth/me'));
    } catch {
      setUser(null);
    } finally {
      ready.value = true;
    }
  }

  /**
   * 登录。
   *
   * @param password 密码
   * @param rememberMe 是否记住我（影响会话有效期）
   * @returns 登录是否成功
   */
  async function login(password: string, rememberMe = false): Promise<boolean> {
    pending.value = true;
    error.value = null;
    try {
      const result = await api.post<{
        user: CurrentUser;
        expiresAt: number;
        token?: string;
      }>('/auth/login', {
        password,
        rememberMe,
      });
      setUser(result.user);
      /**
       * 登录成功 = 用户刚刚亲自证明了身份，此时**必须**清掉持久化的锁定标记。
       *
       * 不清的话有一条很难发现的路径：锁定中会话过期 → 刷新 → 回登录页
       * （此时锁屏组件已卸载，标记却还留在 localStorage）→ 登录成功 →
       * 布局一挂载就被这次旧标记再次锁住，用户会看到「刚输入密码又被要求输入密码」。
       */
      clearPersistedLock();
      // 桌面端：服务端在响应里下发了 token，存进主进程供后续请求使用
      await persistDesktopToken(result.token);
      return true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : '登录失败';
      return false;
    } finally {
      pending.value = false;
      ready.value = true;
    }
  }

  /** 退出登录 */
  async function logout(): Promise<void> {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
      // 桌面端：连同主进程里保存的 token 一起清掉（浏览器端为空操作）
      await clearDesktopToken();
    }
  }

  /**
   * 更新个人信息（昵称与头像字符）。
   *
   * 成功后直接用后端返回值覆盖 user —— 单一数据源，避免本地拼装漂移。
   *
   * @param input 昵称与头像字符
   */
  async function updateProfile(input: { displayName: string; avatarText: string }): Promise<void> {
    setUser(await api.patch<CurrentUser>('/auth/profile', input));
  }

  /**
   * 上传图片头像（multipart，字段名 avatar）。
   *
   * 上传即生效：后端直接落库并返回最新用户信息，无需再点保存。
   *
   * @param file 用户选择的图片文件（类型与大小由后端强制校验）
   */
  async function uploadAvatar(file: File): Promise<void> {
    const form = new FormData();
    form.append('avatar', file);
    setUser(await api.postForm<CurrentUser>('/auth/avatar', form));
  }

  /** 移除图片头像（回退到字符头像），同样即时生效 */
  async function removeAvatar(): Promise<void> {
    setUser(await api.delete<CurrentUser>('/auth/avatar'));
  }

  return {
    user,
    ready,
    pending,
    error,
    setupRequired,
    setupPending,
    isAuthenticated,
    fetchSetupStatus,
    backendUnreachable,
    setup,
    fetchMe,
    login,
    logout,
    updateProfile,
    uploadAvatar,
    removeAvatar,
  };
});
