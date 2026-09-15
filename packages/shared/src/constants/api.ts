/** API 统一前缀（前端与后端共用，避免两边各写一份字符串） */
export const API_PREFIX = '/api/v1';

/**
 * 会话 Cookie 名。
 *
 * 属性固定为 `HttpOnly; SameSite=Lax; Path=/`，**不加 `Secure`** ——
 * 本地运行是 http://localhost，加了会导致 Cookie 完全失效；
 * 桌面端同样走 127.0.0.1，保持同一策略。
 */
export const SESSION_COOKIE = 'wb_session';

/** 会话 token 的随机字节数与哈希算法（库内只存哈希，不存明文） */
export const SESSION_TOKEN = {
  /** 随机字节数（256 bit） */
  BYTES: 32,
  /** 库内存储的哈希算法 */
  HASH: 'sha256',
} as const;

/** 常用请求头 */
export const HEADERS = {
  /** 链路追踪：服务端在错误响应里回传 X-Trace-Id，便于对日志 */
  TRACE_ID: 'X-Trace-Id',
  /** 幂等键（创建类接口可选） */
  IDEMPOTENCY_KEY: 'Idempotency-Key',
  /** 乐观锁：携带上次读到的 updatedAt，不一致时服务端返回 1004 */
  IF_UNMODIFIED_SINCE: 'If-Unmodified-Since',
} as const;

/** 分页默认值（前后端约定，改一处即可全站生效） */
export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_PAGE_SIZE: 20,
  MAX_PAGE_SIZE: 100,
} as const;

/** 时间与格式约定 */
export const TIME = {
  /** API 与数据库统一使用 Unix 毫秒（UTC） */
  UNIT: 'ms',
  /** 前端展示的日期格式（Intl 无法覆盖全部场景时使用） */
  DATE_FORMAT: 'YYYY-MM-DD',
} as const;

/** 文件上传约束（与后端 @fastify/multipart 的限制保持一致） */
export const UPLOAD = {
  MAX_FILE_SIZE: 200 * 1024 * 1024,
  /** 扩展名白名单（真实类型仍需服务端按文件头嗅探，不信任 Content-Type） */
  ALLOWED_EXTENSIONS: [
    // 图片
    'jpg',
    'jpeg',
    'png',
    'gif',
    'webp',
    // 文档
    'md',
    'txt',
    'pdf',
    'doc',
    'docx',
    'xls',
    'xlsx',
    'csv',
    'json',
    // 压缩包
    'zip',
    'tar',
    'gz',
    // 代码 / 文本
    'ts',
    'js',
    'vue',
    'html',
    'css',
    'less',
    'yml',
    'yaml',
  ],
} as const;
