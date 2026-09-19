import { createReadStream } from 'node:fs';
import {
  ChangePasswordInput,
  ERROR_CODES,
  LoginInput,
  SESSION_COOKIE,
  UnlockInput,
  UpdateProfileInput,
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

  /** 更新个人信息（昵称与头像字符） */
  app.patch(
    '/auth/profile',
    { preHandler: requireAuth, schema: { body: UpdateProfileInput } },
    async (request) => {
      const context = getAuthContext(request);
      const user = authService.updateProfile(context.user.id, {
        displayName: request.body.displayName,
        avatarText: request.body.avatarText,
      });
      return ok(user);
    },
  );

  /**
   * 上传图片头像（multipart/form-data，字段名 `avatar`）。
   *
   * 上传即生效并返回最新用户信息 —— 头像是「选一张图」的单步操作，
   * 让用户再点一次保存只会增加困惑；大小与类型限制在服务层强制执行。
   */
  app.post('/auth/avatar', { preHandler: requireAuth }, async (request) => {
    const context = getAuthContext(request);
    const part = await request.file({
      limits: { fileSize: authService.MAX_AVATAR_BYTES, files: 1 },
    });
    if (!part) {
      throw new AppError(ERROR_CODES.VALIDATION_FAILED, '请选择要上传的图片');
    }
    return ok(await authService.updateAvatar(context.user.id, part));
  });

  /** 移除图片头像（回退到字符头像） */
  app.delete('/auth/avatar', { preHandler: requireAuth }, async (request) => {
    const context = getAuthContext(request);
    return ok(await authService.clearAvatar(context.user.id));
  });

  /**
   * 头像图片流。
   *
   * 走鉴权 Cookie 而不是公开静态目录：头像是私有数据的一部分，
   * URL 里也不暴露存储路径。`v` 版本参数由 CurrentUser.avatarUrl 携带，
   * 只用于让浏览器在换头像后放弃旧缓存，服务端不读它。
   */
  app.get('/auth/avatar', { preHandler: requireAuth }, async (request, reply) => {
    const context = getAuthContext(request);
    const { absolutePath, mime } = authService.avatarFile(context.user.id);
    return reply
      .header('Content-Type', mime)
      .header('Cache-Control', 'private, max-age=3600')
      .header('X-Content-Type-Options', 'nosniff')
      .send(createReadStream(absolutePath));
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
