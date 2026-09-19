import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { CurrentUser } from '@workbench/shared';
import { api } from '../api/client';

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

  /** 是否已登录 */
  const isAuthenticated = computed(() => user.value !== null);

  /**
   * 探测当前登录态（应用启动与路由跳转时调用）。
   *
   * 未登录时后端返回 401 / 1001，这里当作正常结果处理（不抛错），
   * 否则控制台会被 401 刷屏。
   */
  async function fetchMe(): Promise<void> {
    try {
      user.value = await api.get<CurrentUser>('/auth/me');
    } catch {
      user.value = null;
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
      const result = await api.post<{ user: CurrentUser; expiresAt: number }>('/auth/login', {
        password,
        rememberMe,
      });
      user.value = result.user;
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
      user.value = null;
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
    user.value = await api.patch<CurrentUser>('/auth/profile', input);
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
    user.value = await api.postForm<CurrentUser>('/auth/avatar', form);
  }

  /** 移除图片头像（回退到字符头像），同样即时生效 */
  async function removeAvatar(): Promise<void> {
    user.value = await api.delete<CurrentUser>('/auth/avatar');
  }

  return {
    user,
    ready,
    pending,
    error,
    isAuthenticated,
    fetchMe,
    login,
    logout,
    updateProfile,
    uploadAvatar,
    removeAvatar,
  };
});
