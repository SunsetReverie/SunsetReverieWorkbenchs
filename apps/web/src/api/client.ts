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

/** 底层 axios 实例：baseURL 用相对路径，dev 由 Vite proxy 转发，桌面端同源 */
const http: AxiosInstance = axios.create({
  baseURL: API_PREFIX,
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
