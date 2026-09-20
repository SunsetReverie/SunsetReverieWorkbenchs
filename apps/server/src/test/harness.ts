import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { getEnv } from '../config/env';
import { closeDatabase, openDatabase } from '../db/client';
import { migrate } from '../db/migrate';
import { API_PREFIX } from '@workbench/shared';
import { hashPassword } from '../lib/password';
import * as userRepo from '../repositories/user.repo';
import { ulid } from '../lib/ulid';

/**
 * 服务端集成测试脚手架。
 *
 * 用 `app.inject()` 跑**完整的 HTTP 管线**（路由、鉴权、Zod 校验、
 * 序列化、错误处理全部真实参与），只把「数据库位置」换成临时目录。
 * 这比给每个 service 写单测更能发现真问题 —— 前几轮的经验是，
 * 出错的往往是「各层之间」，而不是某一层内部。
 *
 * ## 最重要的一条：绝不碰真实数据库
 *
 * `getEnv()` 会缓存，因此必须在它**首次被调用之前**改写 `DATA_DIR`。
 * 而一旦哪里写错，测试就会连到开发者本机那份真实数据上 ——
 * 那是能造成的最大破坏（测试会写库、删库）。
 * 所以这里有一句断言来兜底：拿到的 DATA_DIR 必须就是我们建的那个临时目录。
 */

/** 测试上下文 */
export interface TestContext {
  /** Fastify 实例（用 `app.inject()` 发请求） */
  app: FastifyInstance;
  /** 可直接放进请求头的会话 Cookie */
  cookie: string;
  /** 会话 token 明文（用于验证桌面端的 Bearer 通道） */
  token: string;
  /** 临时数据目录绝对路径 */
  dataDir: string;
  /** 关闭并删除临时目录 */
  cleanup: () => Promise<void>;
}

/**
 * 建一个隔离的测试上下文。
 *
 * @returns 测试上下文
 */
export async function createTestContext(): Promise<TestContext> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wb-test-'));

  // ⚠️ 必须在 getEnv() 首次调用之前设置（它内部有缓存）
  process.env.DATA_DIR = dataDir;
  process.env.LOG_LEVEL = 'fatal';
  // 清掉可能从 .env 带进来的 Key，避免测试意外发出真实请求
  process.env.AI_API_KEY = '';

  const env = getEnv();

  // 兜底断言：宁可在这一句失败，也不要用真实数据库跑测试
  if (env.DATA_DIR !== dataDir) {
    throw new Error(
      `测试数据目录未生效：期望 ${dataDir}，实际 ${env.DATA_DIR}。` +
        '继续下去会连到真实数据库，已中止。',
    );
  }

  const db = openDatabase(env.DATA_DIR);
  migrate(db, join(import.meta.dirname, '../../migrations'));

  const app = buildApp(env);
  await app.ready();

  // 直接建用户与会话，不走登录接口：测试关心的是被测模块，不是登录流程
  const now = Date.now();
  const token = randomBytes(32).toString('hex');

  // 走真实的创建路径（userRepo），而不是手写 SQL ——
  // 手写 INSERT 会在 schema 变更时悄悄失效，而它只是测试脚手架，
  // 失效的后果是「测试还在跑，但造出来的用户不完整」
  const hashed = await hashPassword('test-password-1');
  const user = userRepo.create({
    username: 'local',
    passwordHash: hashed.hash,
    passwordSalt: hashed.salt,
    passwordAlgo: hashed.algo,
    passwordParams: JSON.stringify(hashed.params),
    displayName: '测试用户',
    avatarText: '测',
  });

  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, expires_at, remember_me, last_seen_at, user_agent, ip, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(
    ulid(now + 1),
    user.id,
    createHash('sha256').update(token).digest('hex'),
    now + 3_600_000,
    0,
    now,
    'vitest',
    '127.0.0.1',
    now,
  );

  return {
    app,
    cookie: `wb_session=${token}`,
    token,
    dataDir,
    cleanup: async () => {
      await app.close();
      closeDatabase();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/**
 * 发一个带会话的请求。
 *
 * ⚠️ `url` 传的是**不含前缀**的路径（如 `/ai/sessions`）。
 * 前缀在这里统一补上：让每个用例都手写 `/api/v1`，
 * 早晚会有人漏掉一处，而症状是 404 —— 看起来像路由没注册，
 * 排查半天才发现是自己少写了前缀。
 *
 * @param context 测试上下文
 * @param options 请求参数
 * @returns inject 结果
 */
export async function request(
  context: TestContext,
  options: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    url: string;
    payload?: unknown;
    /** 是否不带会话（用于验证鉴权拦截） */
    anonymous?: boolean;
    /** 额外请求头（如桌面端的 `x-client`、`authorization`） */
    headers?: Record<string, string>;
  },
): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> {
  return context.app.inject({
    method: options.method,
    url: `${API_PREFIX}${options.url}`,
    ...(options.payload === undefined ? {} : { payload: options.payload as object }),
    headers: {
      ...(options.anonymous ? {} : { cookie: context.cookie }),
      ...options.headers,
    },
  });
}

/**
 * 解析响应体里的业务数据。
 *
 * @param response inject 结果
 * @returns 业务数据
 * @throws Error 响应不是预期的封套结构
 */
export function dataOf<T>(response: Awaited<ReturnType<FastifyInstance['inject']>>): T {
  const body = response.json() as { code: number; data: T; message: string };
  if (body.code !== 0) {
    throw new Error(`请求失败：code=${body.code} message=${body.message}`);
  }
  return body.data;
}
