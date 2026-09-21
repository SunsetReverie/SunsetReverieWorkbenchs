import { createReadStream } from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  ChangePasswordInput,
  ERROR_CODES,
  LoginInput,
  RecoveryResetInput,
  SESSION_COOKIE,
  SetupInput,
  UnlockInput,
  UpdateProfileInput,
  type CurrentUser,
} from '@workbench/shared';
import type { AppFastify } from '../app';
import { getEnv } from '../config/env';
import { AppError } from '../lib/errors';
import { ok, okEmpty } from '../lib/response';
import { getAuthContext, requireAuth } from '../plugins/auth';
import * as authService from '../services/auth.service';

/**
 * 写入会话 Cookie。
 *
 * 由「登录」与「首次初始化后自动登录」共用：Cookie 属性必须完全一致，
 * 分散写两处最容易出的错是漏掉 httpOnly（token 就暴露给脚本了）。
 *
 * @param reply Fastify 响应
 * @param result 登录产物（含明文 token 与 Max-Age）
 */
function applySessionCookie(reply: FastifyReply, result: authService.LoginOutput): void {
  reply.setCookie(SESSION_COOKIE, result.token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    /**
     * Secure 由 `COOKIE_SECURE` 决定，默认关闭：
     * 本机与桌面端都是 `http://127.0.0.1`，加了 Secure 的 Cookie
     * 浏览器根本不会发送，表现为「登录成功但下一页又回登录页」。
     * 部署到 HTTPS 时置 `COOKIE_SECURE=true`（见 docs/服务器部署.md）。
     */
    secure: getEnv().COOKIE_SECURE,
    // 未勾选「记住我」时不写 Max-Age → 浏览器会话 Cookie，关闭即失效
    ...(result.maxAgeSeconds === null ? {} : { maxAge: result.maxAgeSeconds }),
  });
}

/**
 * 是否为桌面端客户端（决定要不要在响应体里下发 token）。
 *
 * 用**显式请求头**而不是猜 User-Agent：UA 里出现 "Electron" 并不能证明什么，
 * 而这本质上是一个安全开关，必须由客户端自己声明。
 *
 * @param request Fastify 请求
 * @returns 是否为桌面端
 */
function isDesktopClient(request: FastifyRequest): boolean {
  return request.headers['x-client'] === 'desktop';
}

/**
 * 组出登录响应体。
 *
 * @param result 登录产物
 * @param includeToken 是否把明文 token 放进响应体（仅桌面端为 true）
 * @returns 响应体；浏览器端不含 token 字段
 */
function loginPayload(
  result: authService.LoginOutput,
  includeToken: boolean,
): { user: CurrentUser; expiresAt: number; token?: string } {
  const base = { user: result.user, expiresAt: result.expiresAt };
  return includeToken ? { ...base, token: result.token } : base;
}

/**
 * 认证相关路由。
 *
 * 会话 token 的传递分两个通道（决策与理由见 PLAN §3.6.2）：
 * - **浏览器：只走 httpOnly Cookie**，响应体里绝不返回 token ——
 *   脚本读不到它，也就不存在「不小心写进 localStorage 或日志」的风险；
 * - **桌面端：响应体 + `Authorization: Bearer`**，且仅当请求头带
 *   `X-Client: desktop` 时才下发。跨源场景下 Cookie 要同时满足
 *   `SameSite=None`、CORS 携带凭证与三方 Cookie 策略，三处都可能静默失效。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function authRoutes(app: AppFastify): Promise<void> {
  /**
   * 初始化状态（**无鉴权**）。
   *
   * 前端启动时先探这个接口：未初始化就把用户引导到初始化页，
   * 而不是让他对着登录页猜「为什么密码不对」。
   * 它只回答一个是非题，不泄露任何用户信息。
   */
  app.get('/auth/setup', () => ok({ initialized: authService.isInitialized() }));

  /**
   * 首次初始化：创建本地账户（**无鉴权，仅零用户时可用**）。
   *
   * 创建成功后直接建立会话，前端无需再走一次登录。
   * 并发与「已初始化后禁止再建」的约束见 `authService.createInitialUser`。
   */
  app.post('/auth/setup', { schema: { body: SetupInput } }, async (request, reply) => {
    const result = await authService.createInitialUser(
      { displayName: request.body.displayName, password: request.body.password },
      { userAgent: request.headers['user-agent'] ?? null, ip: request.ip },
    );

    applySessionCookie(reply, result);
    authService.cleanupExpiredSessions();

    return ok(loginPayload(result, isDesktopClient(request)));
  });

  /** 登录 */
  app.post('/auth/login', { schema: { body: LoginInput } }, async (request, reply) => {
    const result = await authService.login({
      password: request.body.password,
      rememberMe: request.body.rememberMe,
      userAgent: request.headers['user-agent'] ?? null,
      ip: request.ip,
    });

    applySessionCookie(reply, result);

    // 顺手清理过期会话，避免表随时间无限增长
    authService.cleanupExpiredSessions();

    return ok(loginPayload(result, isDesktopClient(request)));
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

  /** 恢复码状态（设置页展示：是否已设置、何时生成） */
  app.get('/auth/recovery-code', { preHandler: requireAuth }, (request) => {
    return ok(authService.recoveryCodeStatus(getAuthContext(request).user.id));
  });

  /**
   * 生成恢复码（需登录）。
   *
   * 明文只在这次响应里出现一次；重新生成会让旧码立刻失效。
   * 界面必须提示用户当场抄写 —— 之后没有任何接口能再取出它。
   */
  app.post('/auth/recovery-code', { preHandler: requireAuth }, async (request) => {
    return ok(await authService.issueRecoveryCode(getAuthContext(request).user.id));
  });

  /** 撤销恢复码（关闭这条重置路径） */
  app.delete('/auth/recovery-code', { preHandler: requireAuth }, (request) => {
    authService.revokeRecoveryCode(getAuthContext(request).user.id);
    return okEmpty();
  });

  /**
   * 凭恢复码重置密码（**无鉴权**：忘记密码时本来就没有会话可用）。
   *
   * 退避与错误码统一在服务层处理：失败计数、指数退避与登录共用同一套机制，
   * 只是键带 `recovery:` 前缀，两条路径的失败互不牵连。
   */
  app.post(
    '/auth/reset-with-recovery',
    { schema: { body: RecoveryResetInput } },
    async (request) => {
      await authService.resetPasswordWithRecovery({
        recoveryCode: request.body.recoveryCode,
        newPassword: request.body.newPassword,
        ip: request.ip,
      });
      return okEmpty();
    },
  );
}
