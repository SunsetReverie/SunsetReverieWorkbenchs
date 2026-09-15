import type { FastifyReply, FastifyRequest } from 'fastify';
import { ERROR_CODES, SESSION_COOKIE } from '@workbench/shared';
import { AppError } from '../lib/errors';
import { authenticate, type AuthenticatedContext } from '../services/auth.service';

declare module 'fastify' {
  interface FastifyRequest {
    /** 已通过鉴权的上下文；未鉴权时为 undefined */
    authContext?: AuthenticatedContext;
  }
}

/**
 * 鉴权守卫（作为路由的 `preHandler` 使用）。
 *
 * 放在 preHandler 而不是全局钩子：单用户应用里大多数路由的鉴权方式是
 * 「要么全部需要，要么明确不需要」，逐路由声明比维护一张白名单更好读，
 * 也不会出现「新加路由忘了加白名单」导致意外暴露。
 *
 * ⚠️ **必须是 async 函数**（实测结论，Fastify 5.12）：
 * 同步的 preHandler 会导致请求**永久挂住**，且不报任何错、
 * 日志里只有 `incoming request` 没有 `request completed`，极难定位。
 * 钩子函数的返回值必须是 Promise，否则框架不认为它已完成。
 *
 * @param request Fastify 请求
 * @throws AppError(UNAUTHORIZED) 会话缺失或已过期
 */
export async function requireAuth(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  // cookies 由 @fastify/cookie 装饰，这里收窄类型而不引入 any
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  const token = cookies?.[SESSION_COOKIE];

  const context = authenticate(token);
  if (!context) {
    throw new AppError(ERROR_CODES.UNAUTHORIZED);
  }
  request.authContext = context;
}

/**
 * 取出已鉴权的上下文。
 *
 * 类型上把「可能没有」收窄为「一定有」，避免每个路由都写一次非空判断。
 *
 * @param request Fastify 请求（必须已经过 requireAuth）
 * @returns 登录上下文
 * @throws AppError(UNAUTHORIZED) 路由忘记挂 requireAuth 时抛出（属于编码错误，应尽早暴露）
 */
export function getAuthContext(request: FastifyRequest): AuthenticatedContext {
  if (!request.authContext) {
    throw new AppError(ERROR_CODES.UNAUTHORIZED);
  }
  return request.authContext;
}
