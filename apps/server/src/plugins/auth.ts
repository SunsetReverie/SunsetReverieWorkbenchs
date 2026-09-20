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

/** `Authorization: Bearer <token>` 的前缀（小写比较） */
const BEARER_PREFIX = 'bearer ';

/**
 * 取出会话 token：优先 `Authorization: Bearer`，其次 httpOnly Cookie。
 *
 * **刻意不混用与不回退**：带了 Bearer 就不再读 Cookie ——
 * 两种凭据同时存在时「这条请求到底以谁的身份通过」会变得难以复现，
 * 而身份错乱是安全类问题里最不该靠猜的一种。
 *
 * 两种通道各自服务一种形态（见 PLAN §3.6.2）：
 * 浏览器同源用 Cookie（httpOnly 抗 XSS），桌面端跨源用 Bearer。
 *
 * @param request Fastify 请求
 * @returns 明文 token；两个通道都没有时返回 undefined
 */
function extractSessionToken(request: FastifyRequest): string | undefined {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.toLowerCase().startsWith(BEARER_PREFIX)) {
    const token = header.slice(BEARER_PREFIX.length).trim();
    return token === '' ? undefined : token;
  }

  // cookies 由 @fastify/cookie 装饰，这里收窄类型而不引入 any
  const cookies = (request as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  return cookies?.[SESSION_COOKIE];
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
  const context = authenticate(extractSessionToken(request));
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
