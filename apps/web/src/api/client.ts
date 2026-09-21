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
    /** Electron preload 暴露的桌面端桥接能力；浏览器下不存在 */
    __WORKBENCH_DESKTOP__?: {
      /** 读取已保存的会话 token（主进程用 safeStorage 加密保存） */
      getToken: () => Promise<string | null>;
      /** 保存会话 token */
      setToken: (token: string) => Promise<void>;
      /** 清除会话 token（登出或失效时） */
      clearToken: () => Promise<void>;
      /**
       * 账户救援（仅桌面端）：清空本地账户与数据，退回初始化向导。
       *
       * 二次确认在主进程用**系统对话框**完成，页面状态绕不过去 ——
       * 破坏性操作的确认权因此收敛在主进程，渲染进程只负责发起。
       */
      account: {
        /** @returns 是否执行了重置（用户取消时为 false） */
        resetLocal: () => Promise<boolean>;
      };
    };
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

/**
 * 桌面端会话 token。
 *
 * 浏览器形态恒为 null —— 那条路走 httpOnly Cookie，脚本读不到 token 才谈得上防护 XSS。
 * 桌面端连远程后台是跨源，必须用 Bearer（见 PLAN §3.6.2），token 由
 * `lib/desktop-bridge.ts` 在启动时从主进程的 safeStorage 取回。
 */
let authToken: string | null = null;

/** 是否桌面端客户端（决定要不要声明 `X-Client`，让服务端在登录响应里下发 token） */
let desktopClient = false;

/** token 失效（401）时的回调：桌面端借此清掉主进程里保存的那份 */
let onAuthExpired: (() => void) | null = null;

/**
 * 配置客户端凭据（由桌面端桥接在启动时调用；浏览器下从不调用）。
 *
 * @param options `token` 为会话 token；`desktop` 标记是否桌面端客户端
 */
export function configureClientAuth(options: { token?: string | null; desktop?: boolean }): void {
  if (options.token !== undefined) authToken = options.token;
  if (options.desktop !== undefined) desktopClient = options.desktop;
}

/**
 * 注册「凭据失效」回调。
 *
 * @param handler 401 时调用（清掉主进程保存的 token）
 */
export function setAuthExpiredHandler(handler: (() => void) | null): void {
  onAuthExpired = handler;
}

/**
 * 当前需要附加的认证头。
 *
 * 导出给不走 axios 的请求复用 —— AI 的流式对话是 `fetch` 直连
 * （当初为了能自定义请求头与主动中断才没用 EventSource），
 * 漏掉这里就会出现「桌面端别的功能正常，只有 AI 一直 401」。
 *
 * @returns 需要附加的请求头（浏览器形态下为空对象）
 */
export function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (desktopClient) headers['X-Client'] = 'desktop';
  return headers;
}

/**
 * 当前会话 token（供桌面端桥接做持久化，避免各处各存一份）。
 *
 * @returns token；浏览器形态下为 null
 */
export function currentAuthToken(): string | null {
  return authToken;
}

/**
 * `fetch` 的 `credentials` 取值。
 *
 * - 浏览器形态同源、靠 Cookie ⇒ 必须 `include`；
 * - 桌面端形态靠 Bearer，而**跨源 + `include` 会被浏览器直接拒绝**
 *   （要求服务端开 `Allow-Credentials`，而我们刻意没开）
 *   ⇒ 必须 `omit`，否则 AI 对话与工具确认在桌面端会以网络错误告终。
 *
 * @returns fetch 的 credentials 取值
 */
export function fetchCredentials(): RequestCredentials {
  return desktopClient ? 'omit' : 'include';
}

/** 底层 axios 实例：baseURL 由上面两个函数解析 —— dev 走 Vite proxy，桌面端由 preload 注入 */
const http: AxiosInstance = axios.create({
  baseURL: apiUrl(''),
  timeout: 30_000,
  withCredentials: true, // 会话在 httpOnly Cookie 里（浏览器形态）
});

/**
 * 请求拦截器：附加桌面端凭据。
 *
 * 用拦截器而不是在每个调用点拼头，是因为调用点有几十处 ——
 * 漏一处就是「某个功能在桌面端莫名 401」。
 */
http.interceptors.request.use((config) => {
  /**
   * 凭据模式同样按形态切换。
   *
   * 桌面端跨源时**不能**带凭证：服务端刻意没开 `Allow-Credentials`
   * （Bearer 不需要它，开着反而多一个危险组合），而只要请求是 credentials 模式，
   * 浏览器就会直接拒绝 —— 报错还是一句指向服务端配置的 CORS 提示，
   * 排查时很容易被带偏到「后端 CORS 没配好」上去。
   *
   * 复用 `fetchCredentials()` 而不是再判断一次 `desktopClient`：
   * 两处各判一次，早晚会有一处被改漏。
   */
  config.withCredentials = fetchCredentials() === 'include';

  for (const [key, value] of Object.entries(authHeaders())) {
    config.headers.set(key, value);
  }
  return config;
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

    // 桌面端 token 失效（过期或已被服务端销毁）：就地清掉，
    // 免得拿着废 token 反复请求；同时通知主进程删掉持久化那份
    if (status === 401 && desktopClient && authToken !== null) {
      authToken = null;
      onAuthExpired?.();
    }

    if (body && typeof body.code === 'number') {
      const message = body.message || ERROR_MESSAGES[body.code] || '请求失败';
      return Promise.reject(new ApiError(body.code, message, status));
    }

    // 网络层错误（后端未启动、断网）
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(new ApiError(ERROR_CODES.DATABASE_ERROR, '请求超时，请重试', status));
    }
    if (status === 0) {
      /**
       * 带上**目标地址**，并覆盖两种可能。
       *
       * `fetch` 区分不了「后端没起来」与「跨源被拦」（都是 Failed to fetch），
       * 而桌面端连自建后台时，常见原因恰恰是后者 —— 只问「后端启动了吗」
       * 会让人反复检查一个其实活得好好的服务。
       */
      const origin = resolveApiOrigin();
      return Promise.reject(
        new ApiError(
          ERROR_CODES.DATABASE_ERROR,
          `无法连接后端（${origin === '' ? '同源' : origin}）：请确认服务已启动、地址正确`,
          0,
        ),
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
