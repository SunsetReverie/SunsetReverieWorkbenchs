import {
  ChangePasswordInput,
  ERROR_CODES,
  LoginInput,
  SESSION_COOKIE,
  UnlockInput,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { AppError } from '../lib/errors';
import { ok, okEmpty } from '../lib/response';
import { getAuthContext, requireAuth } from '../plugins/auth';
import * as authService from '../services/auth.service';

/**
 * 认证相关路由。
 *
 * 会话 token 只通过 httpOnly Cookie 传递，**响应体里绝不返回 token** ——
 * 前端拿不到它，也就不存在「不小心写进 localStorage 或日志」的风险。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function authRoutes(app: AppFastify): Promise<void> {
  /** 登录 */
  app.post('/auth/login', { schema: { body: LoginInput } }, async (request, reply) => {
    const result = await authService.login({
      password: request.body.password,
      rememberMe: request.body.rememberMe,
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip,
    });

    reply.setCookie(SESSION_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      // ⚠️ 刻意不加 Secure：本地运行是 http://localhost，加了 Cookie 会完全不生效。
      // 桌面端同样走 127.0.0.1，保持同一策略。
      secure: false,
      // 未勾选「记住我」时不写 Max-Age → 浏览器会话 Cookie，关闭即失效
      ...(result.maxAgeSeconds === null ? {} : { maxAge: result.maxAgeSeconds }),
    });

    // 顺手清理过期会话，避免表随时间无限增长
    authService.cleanupExpiredSessions();

    return ok({ user: result.user, expiresAt: result.expiresAt });
  });

  /** 登出 */
  app.post('/auth/logout', async (request, reply) => {
    const cookies = (request as typeof request & { cookies?: Record<string, string> }).cookies;
    authService.logout(cookies?.[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return okEmpty();
  });

  /** 当前用户（前端启动时探测登录态） */
  app.get('/auth/me', { preHandler: requireAuth }, (request) => {
    const context = getAuthContext(request);
    return ok(context.user);
  });

  /** 解锁（自动锁定后重新校验密码，不销毁会话） */
  app.post(
    '/auth/unlock',
    { preHandler: requireAuth, schema: { body: UnlockInput } },
    async (request) => {
      const context = getAuthContext(request);
      const valid = await authService.verifyCurrentPassword(context.user.id, request.body.password);
      // 用专用码而不是 UNAUTHORIZED：锁屏界面需要区分「密码不对」与「会话已失效」，
      // 前者留在锁屏重试，后者必须回登录页
      if (!valid) throw new AppError(ERROR_CODES.INVALID_PASSWORD, '密码错误');
      return okEmpty();
    },
  );

  /** 修改密码 */
  app.patch(
    '/auth/password',
    { preHandler: requireAuth, schema: { body: ChangePasswordInput } },
    async (request) => {
      const context = getAuthContext(request);
      const revoked = await authService.changePassword({
        userId: context.user.id,
        sessionId: context.sessionId,
        currentPassword: request.body.currentPassword,
        newPassword: request.body.newPassword,
      });
      return ok({ revokedSessions: revoked });
    },
  );
}
