import { ERROR_CODES, ERROR_HTTP_STATUS, ERROR_MESSAGES, type ErrorCode } from '@workbench/shared';

/**
 * 业务异常。
 *
 * 服务层只抛这个类型，由统一的错误处理器翻译成 `{ code, data, message }` +
 * 对应的 HTTP 状态码。好处是业务代码不必关心「返回什么状态码」，
 * 也不会出现同一个错误在不同路由里返回不同 code 的情况。
 *
 * @example
 * throw new AppError(ERROR_CODES.CONFLICT, '该收藏已存在');
 */
export class AppError extends Error {
  /** 业务错误码 */
  readonly code: ErrorCode;

  /** 附加信息（如字段级校验错误），会放进响应的 data 字段 */
  readonly details: unknown;

  /**
   * @param code 业务错误码（见 shared/constants/errors.ts）
   * @param message 面向用户的提示；不传则用错误码的默认文案
   * @param details 附加信息，可选
   */
  constructor(code: ErrorCode, message?: string, details?: unknown) {
    super(message ?? ERROR_MESSAGES[code] ?? '请求失败');
    this.name = 'AppError';
    this.code = code;
    this.details = details;
  }

  /** 该错误对应的 HTTP 状态码 */
  get httpStatus(): number {
    return ERROR_HTTP_STATUS[this.code] ?? 500;
  }

  /** 是否属于「服务端内部问题」（决定是否把 message 直接给用户看） */
  get isServerFault(): boolean {
    return this.httpStatus >= 500;
  }
}

/** 常用快捷构造，减少调用处重复写 ERROR_CODES */
export const errors = {
  /**
   * 参数不合法。
   * @param detail 具体说明
   */
  validation: (detail?: string): AppError =>
    new AppError(
      ERROR_CODES.VALIDATION_FAILED,
      detail ?? ERROR_MESSAGES[ERROR_CODES.VALIDATION_FAILED],
    ),

  /** 未登录 / 会话失效 */
  unauthorized: (): AppError => new AppError(ERROR_CODES.UNAUTHORIZED),

  /**
   * 资源不存在。
   * @param what 资源描述，用于生成提示文案
   */
  notFound: (what = '资源'): AppError => new AppError(ERROR_CODES.NOT_FOUND, `${what}不存在`),

  /**
   * 数据冲突（重名、乐观锁失败、重复 URL）。
   * @param message 具体说明
   */
  conflict: (message: string): AppError => new AppError(ERROR_CODES.CONFLICT, message),
} as const;
