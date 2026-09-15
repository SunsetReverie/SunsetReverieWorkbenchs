import { ERROR_CODES, type ApiResponse } from '@workbench/shared';

/**
 * 成功响应封套。
 *
 * 所有路由都必须经它返回，保证前端拦截器只需处理一种结构。
 * 失败路径不在这里 —— 由 AppError + 全局错误处理器统一翻译。
 *
 * @param data 业务数据
 * @returns 统一响应对象
 */
export function ok<T>(data: T): ApiResponse<T> {
  return { code: ERROR_CODES.OK, data, message: 'ok' };
}

/**
 * 无返回值的成功响应（如登出）。
 *
 * @returns 统一响应对象，data 为 null
 */
export function okEmpty(): ApiResponse<null> {
  return { code: ERROR_CODES.OK, data: null, message: 'ok' };
}
