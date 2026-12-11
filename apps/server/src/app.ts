import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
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
import { registerStaticSite } from './plugins/static-site';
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
    /**
     * 反代后的真实来访地址。
     *
     * 默认 `false`（直连）：此时信任 `X-Forwarded-For` 等于让客户端伪造 IP，
     * 而登录失败退避按 IP 计数 —— 伪造即可绕过退避、无限次试密码。
     *
     * 开启时用 `'loopback'` 而不是 `true`：
     * - `true` 信任**整条** XFF 链（含客户端自己塞进来的那截），
     *   攻击者直接发一个 `X-Forwarded-For` 就能冒充任意 IP；
     * - `'loopback'` 只信任**来自回环地址**（127.0.0.1）的代理 ——
     *   正好匹配推荐形态「Nginx / Caddy 与应用同机」，此时只有代理的话被采信；
     *   若有人绕过反代直连本端口，其 XFF 一律忽略。
     *
     * （Fastify 5 的 trustProxy 不接受数字跳数，故不用 `1`。）
     */
    trustProxy: env.TRUST_PROXY ? 'loopback' : false,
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

  /**
   * CORS：`DESKTOP_ORIGIN` **始终放行**，其余来源由 `CORS_ORIGINS` 追加。
   *
   * 为什么桌面端来源不用配：桌面端连自建后台是官方支持的用法（PLAN §3.6 远程形态），
   * 要求使用者额外配一个环境变量才能登录，等于把内部约定变成使用门槛 ——
   * 而漏配的表现只是一句笼统的「无法连接」，排查成本很高。
   *
   * 放行它是安全的：`app://` 是本机 Electron 应用注册的自定义协议，
   * **网页无法把 Origin 伪造成它**（浏览器不允许页面自定义 Origin），
   * 因此这条规则只对本机的桌面端生效 —— 而那台机器本来就能直连这个服务，
   * 没有引入新的暴露面。
   *
   * 刻意不开凭证模式（`credentials: false`）：桌面端把 token 放在
   * `Authorization` 头里，不依赖 Cookie —— 也就避开了
   * 「任意来源 + Allow-Credentials」这个经典的危险组合。
   */
  /** 桌面端的固定来源；与 `apps/desktop/src/main.ts` 的 `APP_ORIGIN` 是同一个值 */
  const DESKTOP_ORIGIN = 'app://workbench';

  const corsOrigins = [
    ...new Set([
      DESKTOP_ORIGIN,
      ...env.CORS_ORIGINS.split(',')
        .map((item) => item.trim())
        .filter((item) => item !== ''),
    ]),
  ];

  void app.register(cors, {
    origin: corsOrigins,
    credentials: false,
    // X-Client 是桌面端的显式声明（决定要不要下发 token），必须放行
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Client'],
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
  app.log.info({ origins: corsOrigins }, '已开放跨源访问（含桌面端来源）');

  /**
   * multipart 必须**注册为插件**，否则 `request.parts()` 不存在、
   * 且 `multipart/form-data` 没有对应的内容类型解析器，
   * 所有上传请求都会直接得到 415 `Unsupported Media Type`。
   *
   * 这里只注册能力，**具体的大小/数量限制在路由里按次传**
   * （`request.parts({ limits })`）—— 因为限制值是文件模块的业务约束，
   * 放在应用装配层会让它和模块脱节，改的时候容易漏掉一处。
   */
  void app.register(multipart, {
    // 不把字段挂到 body 上：我们只用流式 API，挂上去反而多一层对象拷贝
    attachFieldsToBody: false,
    limits: {
      // 兜底上限，略高于业务上限：真正的判定在路由与存储层，
      // 这里只是防止完全没有限制时被一个请求拖垮
      fileSize: 256 * 1024 * 1024,
      files: 30,
      fields: 20,
    },
  });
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
   * 对外部署形态的配置检查（部署方式见 docs/服务器部署.md）。
   *
   * 这两项单独看都合理，**组合错**才出问题，且症状都显现在别处
   * （Cookie 不生效、日志里 IP 全是代理地址），因此提前在启动日志里说清。
   * 放在装配层而不是进程入口：这些开关正是装配时被消费的，也便于测试触发。
   */
  if (env.TRUST_PROXY && !env.COOKIE_SECURE) {
    app.log.warn(
      '已信任反向代理，但 COOKIE_SECURE=false —— HTTPS 部署请置 true，否则会话 Cookie 会在明文请求中带上',
    );
  }
  if (env.HOST !== '127.0.0.1' && !env.TRUST_PROXY) {
    app.log.warn(
      { host: env.HOST },
      '直接对外监听且未信任代理：请确认请求已由前置代理终止 TLS（否则密码与会话是明文）',
    );
  }

  /**
   * 前端静态站点：`pnpm build` 之后，只启动后端就能连前端一起用。
   *
   * 必须放在 API 路由之后：静态插件注册的是通配路由，虽然 Fastify 的
   * 路由优先级本就「静态段 > 通配」，但先声明 API 能避免将来有人把通配
   * 换成更宽的前缀时误吞接口。
   */
  const spaReady = registerStaticSite(app);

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
      /**
       * 具体原因已在 data.errors 里，但只回一句「请求参数不合法」时用户
       * 只能靠猜（长度不够？还是复杂度不够？）。挑第一条可读的 schema
       * 文案作为 message，字段级明细仍保留在 data.errors 中。
       */
      const firstIssue = (error.validation as Array<{ message?: unknown }>)[0];
      const message =
        typeof firstIssue?.message === 'string' && firstIssue.message !== ''
          ? firstIssue.message
          : ERROR_MESSAGES[ERROR_CODES.VALIDATION_FAILED];
      return reply.status(400).send({
        code: ERROR_CODES.VALIDATION_FAILED,
        data: { errors: error.validation },
        message,
      });
    }

    // ---- 其他 ----
    const statusCode = typeof error.statusCode === 'number' ? error.statusCode : 500;
    const status = statusCode >= 400 ? statusCode : 500;

    /**
     * 上传相关的超限由 multipart 库抛出，必须单独识别。
     *
     * 它的 message 是英文的 `FST_REQ_FILE_TOO_LARGE`，状态码 413。
     * 不识别的话会落进下面的 `VALIDATION_FAILED`（1000），
     * 用户看到「请求参数不合法」，而真实原因是「文件太大」——
     * 这是两种完全不同的补救动作（换个文件 vs 改参数）。
     */
    // ⚠️ 必须同时看 `code` 与 `message`：Fastify 系插件的错误码在
    // `error.code` 上（'FST_REQ_FILE_TOO_LARGE'），message 是英文人话
    // （'request file too large, please check multipart config'）。
    // 只匹配 message 会漏掉，结果 413 被归成 1000「请求参数不合法」。
    const errorCode = (error as { code?: unknown }).code;
    const isMultipartLimit =
      (typeof errorCode === 'string' && errorCode.startsWith('FST_')) ||
      error.message.includes('FST_REQ_FILE_TOO_LARGE') ||
      error.message.includes('FST_FILES_LIMIT') ||
      error.message.includes('FST_PARTS_LIMIT');

    if (isMultipartLimit) {
      request.log.warn({ traceId, err: error }, '上传超出限制');
      void reply.header('X-Trace-Id', traceId);
      return reply.status(413).send({
        code: ERROR_CODES.FILE_TOO_LARGE,
        data: null,
        message: ERROR_MESSAGES[ERROR_CODES.FILE_TOO_LARGE],
      });
    }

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
   * 404 兜底。
   *
   * 分两种情形：
   * 1. **前端路由**（history 模式）：非 API 路径 + 想要 HTML → 回 index.html，
   *    由前端路由自己解析。否则在 `/notes/xxx` 这类地址上刷新会得到 404 ——
   *    而 Vite dev server 自带这个回落，生产托管漏掉它就会出现
   *    「开发时好好的，构建后刷新 404」。
   * 2. **真不存在的接口**：保持与业务响应一致的封套结构，
   *    避免前端拦截器拿到 Fastify 默认格式而无法解析。
   */
  app.setNotFoundHandler((request, reply) => {
    const wantsHtml = request.headers.accept?.includes('text/html') === true;
    const isSpaRoute = request.method === 'GET' && !request.url.startsWith(API_PREFIX) && wantsHtml;

    if (spaReady && isSpaRoute) {
      void reply.sendFile('index.html');
      return;
    }

    return reply.status(404).send({
      code: ERROR_CODES.NOT_FOUND,
      data: null,
      message: `接口不存在：${request.method} ${request.url}`,
    });
  });

  return app;
}
