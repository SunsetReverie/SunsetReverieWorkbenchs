import axios, { type AxiosError, type AxiosInstance } from 'axios';
import { API_PREFIX, ERROR_CODES, ERROR_MESSAGES, type ApiResponse } from '@workbench/shared';

/** 业务错误：把后端返回的 code 与 message 一起抛出，便于上层按 code 分支 */
export class ApiError extends Error {
  /** 业务错误码（见 shared/constants/errors.ts） */
  readonly code: number;
  /** HTTP 状态码 */
  readonly status: number;

  /**
   * @param code 业务错误码
   * @param message 面向用户的提示
   * @param status HTTP 状态码
   */
  constructor(code: number, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }

  /** 是否为「未登录 / 会话失效」 */
  get isUnauthorized(): boolean {
    return this.code === ERROR_CODES.UNAUTHORIZED;
  }
}

/**
 * 桌面端注入的 API 基址。
 *
 * 由 Electron 的 preload 在渲染进程脚本执行**之前**写入（本地服务模式的动态端口，
 * 或远程服务模式里用户配置的地址）。浏览器形态下不存在这个全局量。
 */
declare global {
  interface Window {
    /** 由 Electron preload 注入的 API 基址；浏览器下不存在 */
    __WORKBENCH_API_ORIGIN__?: string;
  }
}

/**
 * 解析 API 基址（**运行时**解析，不做编译期注入）。
 *
 * 三种运行形态共用这一处：
 * - 浏览器（含后端托管前端）：返回空串 → 所有请求走相对路径，同源；
 * - 桌面端 · 本地服务：`http://127.0.0.1:<动态端口>`；
 * - 桌面端 · 远程服务：用户配置的地址，如 `https://workbench.example.com`。
 *
 * 刻意读 `globalThis` 而不是构建变量：Web 产物必须能在任意后端下工作，
 * 基址写进产物就等于把「前端能连任意后端」这件事做死了。
 *
 * @returns 基址（无尾斜杠）；浏览器下为空串
 */
export function resolveApiOrigin(): string {
  const injected = typeof window === 'undefined' ? undefined : window.__WORKBENCH_API_ORIGIN__;
  if (typeof injected !== 'string' || injected === '') return '';
  // 去掉尾斜杠：拼接时统一由调用方补，避免出现 //api/v1
  return injected.replace(/\/+$/, '');
}

/**
 * 拼接完整的 API 地址（不含 `/api/v1` 前缀的路径传入）。
 *
 * 用于 axios 之外的场景：`<a href>` 直链下载、`<img src>`、以及自己发起的 `fetch`
 * ——这些都不受 axios 的 `baseURL` 影响，漏掉就会出现「桌面端远程模式下
 * 下载/头像/流式请求全部指向本地」的问题。
 *
 * @param path 以 `/` 开头的 API 路径（如 `/notes/1/export`）
 * @returns 可直接使用的地址
 */
export function apiUrl(path: string): string {
  return `${resolveApiOrigin()}${API_PREFIX}${path}`;
}

/**
 * 把后端返回的**根相对地址**补成完整地址。
 *
 * 典型例子是 `avatarUrl`（后端返回 `/api/v1/auth/avatar?v=...`）。
 * 浏览器下原样返回（同源），桌面端远程模式下补上 origin。
 *
 * @param url 后端返回的地址（可为 null）
 * @returns 补全后的地址；入参为 null 时返回 null
 */
export function absoluteUrl(url: string | null): string | null {
  if (!url) return null;
  // 已经是完整地址（http/https/data:）时不动
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `${resolveApiOrigin()}${url}`;
}

/** 底层 axios 实例：baseURL 由上面两个函数解析 —— dev 走 Vite proxy，桌面端由 preload 注入 */
const http: AxiosInstance = axios.create({
  baseURL: apiUrl(''),
  timeout: 30_000,
  withCredentials: true, // 会话在 httpOnly Cookie 里
});

/**
 * 响应拦截器：把 `{ code, data, message }` 拆包成 data，
 * 非 0 的 code 一律抛 ApiError —— 调用方只需处理正常值与异常两种情况。
 */
http.interceptors.response.use(
  (response) => response,
  (error: AxiosError<ApiResponse<unknown>>) => {
    const status = error.response?.status ?? 0;
    const body = error.response?.data;

    if (body && typeof body.code === 'number') {
      const message = body.message || ERROR_MESSAGES[body.code] || '请求失败';
      return Promise.reject(new ApiError(body.code, message, status));
    }

    // 网络层错误（后端未启动、断网）
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(new ApiError(ERROR_CODES.DATABASE_ERROR, '请求超时，请重试', status));
    }
    if (status === 0) {
      return Promise.reject(
        new ApiError(ERROR_CODES.DATABASE_ERROR, '无法连接本地服务，请确认后端已启动', 0),
      );
    }
    return Promise.reject(new ApiError(ERROR_CODES.DATABASE_ERROR, error.message, status));
  },
);

/**
 * 统一请求封装：返回业务数据（已拆包），失败抛 ApiError。
 */
export const api = {
  /**
   * GET 请求。
   * @param url 相对路径（不含 /api/v1 前缀）
   * @param params 查询参数
   * @returns 业务数据
   */
  async get<T>(url: string, params?: Record<string, unknown>): Promise<T> {
    const res = await http.get<ApiResponse<T>>(url, { params });
    return unwrap(res.data);
  },

  /**
   * POST 请求。
   * @param url 相对路径
   * @param body 请求体
   * @returns 业务数据
   */
  async post<T>(url: string, body?: unknown): Promise<T> {
    const res = await http.post<ApiResponse<T>>(url, body);
    return unwrap(res.data);
  },

  /**
   * 上传二进制（multipart/form-data）。
   *
   * 单独一个方法而不是复用 `post`，有两个不能省的差别：
   * 1. **不能设 `Content-Type`**。multipart 的分隔符 boundary 由浏览器生成，
   *    手写 `Content-Type: multipart/form-data` 会让请求缺少 boundary，
   *    服务端直接解析失败 —— 而且报错信息与真正的原因毫不相干。
   *    交给 axios/浏览器自己设，它会补上完整值。
   * 2. **超时不能沿用 30 秒**。上传是「读文件 + 走网络 + 落盘」，
   *    几十 MB 的附件在机械盘上就可能超半分钟，而超时后前端只会看到
   *    「请求超时」，让人以为是网络问题。
   *
   * @param url 相对路径
   * @param form 表单数据
   * @returns 业务数据
   */
  async postForm<T>(url: string, form: FormData): Promise<T> {
    const res = await http.post<ApiResponse<T>>(url, form, { timeout: 10 * 60_000 });
    return unwrap(res.data);
  },

  /**
   * PATCH 请求。
   * @param url 相对路径
   * @param body 请求体
   * @returns 业务数据
   */
  async patch<T>(url: string, body?: unknown): Promise<T> {
    const res = await http.patch<ApiResponse<T>>(url, body);
    return unwrap(res.data);
  },

  /**
   * DELETE 请求。
   * @param url 相对路径
   * @returns 业务数据
   */
  async delete<T>(url: string): Promise<T> {
    const res = await http.delete<ApiResponse<T>>(url);
    return unwrap(res.data);
  },
};

/**
 * 拆包统一响应。
 *
 * @param body 后端返回的信封结构
 * @returns 业务数据
 * @throws ApiError 当 code 非 0 时抛出
 */
function unwrap<T>(body: ApiResponse<T>): T {
  if (body.code !== ERROR_CODES.OK) {
    throw new ApiError(body.code, body.message || ERROR_MESSAGES[body.code] || '请求失败', 200);
  }
  return body.data as T;
}
