import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { API_PREFIX, ERROR_CODES, ERROR_MESSAGES } from '@workbench/shared';
import type { Env } from './config/env';
import { getDatabase } from './db/client';
import { listAppliedMigrations } from './db/migrate';
import { AppError } from './lib/errors';
import { registerRoutes } from './routes';

/**
 * 构建 Fastify 基础实例。
 *
 * 独立成一个函数是为了用 `ReturnType` 推导出带 Zod 类型提供者的实例类型
 * （`AppFastify`），路由文件据此获得 request.body 的类型推导 ——
 * 避免在业务代码里到处写 `as` 断言。
 *
 * @param env 已校验的环境变量
 * @returns 配置完成但尚未 listen 的 Fastify 实例
 */
function createInstance(env: Env) {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty',
              options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
            }
          : undefined,
      // 脱敏：这些字段一律替换；笔记正文与 AI 对话内容永不写日志
      redact: {
        paths: [
          'req.headers.cookie',
          'req.headers.authorization',
          'password',
          '*.password',
          '*.currentPassword',
          '*.newPassword',
          '*.token',
          '*.apiKey',
        ],
        censor: '***',
      },
    },
    trustProxy: false,
  });

  return app.withTypeProvider<ZodTypeProvider>();
}

/** 应用实例类型（带 Zod 类型提供者），路由文件用它做参数类型 */
export type AppFastify = ReturnType<typeof createInstance>;

/**
 * 构建完整应用（插件 + 路由 + 统一错误处理）。
 *
 * 横切关注点（鉴权、错误处理、限流、Cookie）全部在插件层完成，不侵入业务路由。
 *
 * @param env 已校验的环境变量
 * @returns 可直接 `listen()` 或测试用 `inject()` 的 Fastify 实例
 */
export function buildApp(env: Env): AppFastify {
  const app = createInstance(env);

  // Zod 驱动校验与序列化：schema 即类型，同时产出运行时校验
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  /**
   * 允许「声明了 application/json 但 body 为空」的请求。
   *
   * 我们有一批天然没有请求体的 POST（`/auth/logout`、`/todos/:id/toggle`）。
   * Fastify 默认会直接回 400「Body cannot be empty when content-type is set to
   * 'application/json'」—— 而 curl、Postman 以及不少 HTTP 客户端在发 POST 时
   * **会默认带上 Content-Type**，于是这些接口在手工调试时全部不可用，
   * 报错信息还指向一个跟业务无关的地方。
   *
   * 空 body 一律按 `{}` 处理：
   * - 无请求体的接口正常工作；
   * - 需要字段的接口会走 Zod 校验，返回**字段级**错误（1000），
   *   比一句「body 不能为空」有用得多。
   */
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const raw = typeof body === 'string' ? body.trim() : '';
    if (raw === '') {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw) as unknown);
    } catch (error) {
      done(error as Error, undefined);
    }
  });

  void app.register(cookie);
  void app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
    // 超限时返回统一信封，而不是 Fastify 的默认结构
    errorResponseBuilder: () => ({
      code: ERROR_CODES.TOO_MANY_REQUESTS,
      data: null,
      message: ERROR_MESSAGES[ERROR_CODES.TOO_MANY_REQUESTS],
    }),
  });

  /**
   * 健康检查。
   *
   * 无需鉴权：桌面端主进程用它探活，确认后端已就绪再显示窗口。
   */
  app.get(`${API_PREFIX}/system/health`, () => {
    const migrations = listAppliedMigrations(getDatabase());
    return {
      code: ERROR_CODES.OK,
      data: {
        status: 'ok',
        uptimeSeconds: Math.round(process.uptime()),
        node: process.versions.node,
        migrations,
      },
      message: 'ok',
    };
  });

  // 业务路由统一挂 /api/v1 前缀，路由文件内部只写相对路径
  void app.register(registerRoutes, { prefix: API_PREFIX });

  /**
   * 统一错误处理。
   *
   * 分三类：
   * 1. `AppError` —— 业务异常，用自带的 code 与 HTTP 状态；
   * 2. Zod 校验失败 —— 1000 且带上字段级错误；
   * 3. 其他未预期异常 —— 500 / 2000，只回通用文案。
   *
   * 原则：**绝不把堆栈、SQL 语句、文件绝对路径返回给客户端**。
   */
  app.setErrorHandler((rawError, request, reply) => {
    // 配合 Zod 类型提供者时，handler 的 error 参数会被推断为 unknown，
    // 这里显式收窄而不是用 any 绕过
    const traceId = randomUUID();

    // ---- 业务异常 ----
    if (rawError instanceof AppError) {
      if (rawError.isServerFault) {
        request.log.error({ traceId, err: rawError }, '业务异常（服务端问题）');
      } else {
        request.log.info({ traceId, code: rawError.code, msg: rawError.message }, '业务异常');
      }
      return reply.status(rawError.httpStatus).send({
        code: rawError.code,
        data: rawError.details ?? null,
        message: rawError.message,
      });
    }

    const error = rawError as FastifyError & { validation?: unknown[] };

    // ---- Zod 校验失败 ----
    if (error.validation) {
      request.log.warn({ traceId, err: error }, '参数校验失败');
      return reply.status(400).send({
        code: ERROR_CODES.VALIDATION_FAILED,
        data: { errors: error.validation },
        message: ERROR_MESSAGES[ERROR_CODES.VALIDATION_FAILED],
      });
    }

    // ---- 其他 ----
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500;
    const status = statusCode >= 400 ? statusCode : 500;

    /**
     * 按状态码归类，**不能一律当成数据库错误**。
     *
     * Fastify 自身抛出的 4xx（body 解析失败、Content-Type 不支持等）是
     * 「请求有问题」，归到 2000（本地数据异常）会把人往错误的方向带 ——
     * 曾经就因此把一个请求格式问题排查成了数据库问题。
     */
    const code =
      status === 401
        ? ERROR_CODES.UNAUTHORIZED
        : status >= 500
          ? ERROR_CODES.DATABASE_ERROR
          : ERROR_CODES.VALIDATION_FAILED;

    request.log.error({ traceId, err: error }, '请求处理失败');
    void reply.header('X-Trace-Id', traceId);
    return reply.status(status).send({
      code,
      data: null,
      message: status >= 500 ? ERROR_MESSAGES[ERROR_CODES.DATABASE_ERROR] : error.message,
    });
  });

  /**
   * 404 兜底：保持与业务响应一致的封套结构，
   * 避免前端拦截器拿到 Fastify 默认格式而无法解析。
   */
  app.setNotFoundHandler((request, reply) => {
    return reply.status(404).send({
      code: ERROR_CODES.NOT_FOUND,
      data: null,
      message: `接口不存在：${request.method} ${request.url}`,
    });
  });

  return app;
}
