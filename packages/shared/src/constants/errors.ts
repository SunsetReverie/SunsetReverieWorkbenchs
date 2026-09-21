/**
 * 业务错误码。
 *
 * 前端按 code 做差异化处理，**不要靠 message 字符串匹配** ——
 * 文案随时会改，code 不会。
 *
 * 详细说明见 docs/API接口清单.md §6。
 */
export const ERROR_CODES = {
  /** 成功 */
  OK: 0,

  /** 参数校验失败（data 内含字段级错误） */
  VALIDATION_FAILED: 1000,
  /** 未登录 / 会话失效 */
  UNAUTHORIZED: 1001,
  /** 密码不正确（登录 / 解锁 / 修改密码时校验当前密码失败） */
  INVALID_PASSWORD: 1006,
  /** 恢复码不正确（凭恢复码重置密码时校验失败） */
  INVALID_RECOVERY_CODE: 1007,
  /** 无权限 */
  FORBIDDEN: 1002,
  /** 资源不存在（或已软删除） */
  NOT_FOUND: 1003,
  /** 冲突：乐观锁失败 / 重名 / URL 重复 */
  CONFLICT: 1004,
  /** 请求过于频繁 */
  TOO_MANY_REQUESTS: 1005,

  /** 数据库错误 */
  DATABASE_ERROR: 2000,

  /** 文件类型不在白名单 */
  FILE_TYPE_NOT_ALLOWED: 3000,
  /** 文件超过大小限制 */
  FILE_TOO_LARGE: 3001,
  /** 网页元数据抓取失败 */
  FETCH_META_FAILED: 3002,
  /** 目标地址不被允许（内网 / 回环，SSRF 防护） */
  URL_NOT_ALLOWED: 3003,
  /**
   * 存储写入失败（磁盘不可写 / 空间不足 / 文件已丢失）。
   *
   * 单独一个码而不是复用 2000（数据库错误）：两者排查方向完全不同，
   * 把「磁盘满了」报成「数据库异常」会让人去翻 SQL 日志。
   */
  STORAGE_ERROR: 3004,

  /** AI 上游错误 */
  AI_UPSTREAM_ERROR: 4000,
  /** 未配置 AI API Key */
  AI_NOT_CONFIGURED: 4001,
  /** AI 调用超限 */
  AI_RATE_LIMITED: 4002,
  /** AI 工具调用被用户拒绝（属正常流程，不是错误） */
  AI_TOOL_REJECTED: 4003,

  /** 备份 / 恢复失败 */
  BACKUP_FAILED: 5000,
  /** 备份包校验失败 */
  BACKUP_INVALID: 5001,
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/** 错误码 → 默认中文文案（服务端可覆盖为更具体的说明） */
export const ERROR_MESSAGES: Readonly<Record<number, string>> = {
  [ERROR_CODES.OK]: 'ok',
  [ERROR_CODES.VALIDATION_FAILED]: '请求参数不合法',
  [ERROR_CODES.UNAUTHORIZED]: '登录状态已失效，请重新登录',
  [ERROR_CODES.INVALID_PASSWORD]: '密码不正确',
  [ERROR_CODES.INVALID_RECOVERY_CODE]: '恢复码不正确',
  [ERROR_CODES.FORBIDDEN]: '没有权限执行该操作',
  [ERROR_CODES.NOT_FOUND]: '请求的资源不存在',
  [ERROR_CODES.CONFLICT]: '数据已被修改，请刷新后重试',
  [ERROR_CODES.TOO_MANY_REQUESTS]: '操作过于频繁，请稍后再试',
  [ERROR_CODES.DATABASE_ERROR]: '本地数据异常',
  [ERROR_CODES.FILE_TYPE_NOT_ALLOWED]: '不支持的文件类型',
  [ERROR_CODES.FILE_TOO_LARGE]: '文件超过大小限制',
  [ERROR_CODES.FETCH_META_FAILED]: '网页信息抓取失败，可手动填写',
  [ERROR_CODES.URL_NOT_ALLOWED]: '该地址不被允许访问',
  [ERROR_CODES.STORAGE_ERROR]: '文件存储失败',
  [ERROR_CODES.AI_UPSTREAM_ERROR]: '模型服务响应异常',
  [ERROR_CODES.AI_NOT_CONFIGURED]: '尚未配置 AI API Key',
  [ERROR_CODES.AI_RATE_LIMITED]: 'AI 调用次数已达上限',
  [ERROR_CODES.AI_TOOL_REJECTED]: '操作已被取消',
  [ERROR_CODES.BACKUP_FAILED]: '备份或恢复失败',
  [ERROR_CODES.BACKUP_INVALID]: '备份包校验失败，已拒绝覆盖当前数据',
};

/** 错误码 → 对应的 HTTP 状态码 */
export const ERROR_HTTP_STATUS: Readonly<Record<number, number>> = {
  [ERROR_CODES.OK]: 200,
  [ERROR_CODES.VALIDATION_FAILED]: 400,
  [ERROR_CODES.UNAUTHORIZED]: 401,
  [ERROR_CODES.INVALID_PASSWORD]: 401,
  [ERROR_CODES.INVALID_RECOVERY_CODE]: 401,
  [ERROR_CODES.FORBIDDEN]: 403,
  [ERROR_CODES.NOT_FOUND]: 404,
  [ERROR_CODES.CONFLICT]: 409,
  [ERROR_CODES.TOO_MANY_REQUESTS]: 429,
  [ERROR_CODES.DATABASE_ERROR]: 500,
  [ERROR_CODES.FILE_TYPE_NOT_ALLOWED]: 400,
  [ERROR_CODES.FILE_TOO_LARGE]: 413,
  [ERROR_CODES.FETCH_META_FAILED]: 502,
  [ERROR_CODES.URL_NOT_ALLOWED]: 400,
  [ERROR_CODES.STORAGE_ERROR]: 500,
  [ERROR_CODES.AI_UPSTREAM_ERROR]: 502,
  [ERROR_CODES.AI_NOT_CONFIGURED]: 500,
  [ERROR_CODES.AI_RATE_LIMITED]: 429,
  [ERROR_CODES.AI_TOOL_REJECTED]: 409,
  [ERROR_CODES.BACKUP_FAILED]: 500,
  [ERROR_CODES.BACKUP_INVALID]: 400,
};
