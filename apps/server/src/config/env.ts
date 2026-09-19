import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AI_PROVIDER_KEYS } from '@workbench/shared';
import { z } from 'zod';

/**
 * 仓库根目录。
 *
 * 本文件位于 `<root>/apps/server/src/config/env.ts`，向上四级即仓库根。
 * 之所以要算出来：通过 `pnpm --filter @workbench/server dev` 启动时
 * 工作目录是**包目录**而不是仓库根，若把 `DATA_DIR=./data` 按 cwd 解析，
 * 数据库会落到 `apps/server/data`，与文档约定（仓库根 `data/`）不一致。
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/**
 * 环境变量契约。
 *
 * 启动即校验：缺失或非法一律**直接退出**，不允许「跑起来才发现配错」——
 * 半配置状态下的服务会以更难排查的方式失败（例如静默连到错误的数据库）。
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** 只监听本机。绝不监听 0.0.0.0 —— 否则同一网络下任何人都能访问全部数据 */
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** 运行期数据目录（数据库 / 附件 / 备份 / 日志） */
  DATA_DIR: z.string().default('./data'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  // ---- AI（Key 只存服务端，前端永不接触）----
  AI_PROVIDER: z.enum(AI_PROVIDER_KEYS).default('deepseek'),
  AI_API_KEY: z.string().default(''),
  AI_BASE_URL: z.string().default('https://api.deepseek.com'),
  AI_MODEL: z.string().default('deepseek-chat'),
  /**
   * 向量模型（语义检索用，OpenAI 兼容 /embeddings 端点）。
   * 留空表示不做语义检索 —— 检索回落纯关键词，其余功能不受影响。
   * 界面档案里也可按档案单独配置，优先级高于这里。
   */
  AI_EMBEDDING_MODEL: z.string().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  AI_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(20),

  // ---- 备份 ----
  BACKUP_KEEP: z.coerce.number().int().min(1).max(100).default(10),
});

/** 校验后的环境变量类型 */
export type Env = z.infer<typeof EnvSchema>;

/**
 * 极简 .env 读取器。
 *
 * 不引 dotenv：Node 24 已有 `--env-file`，但我们还需要「文件不存在时静默跳过」，
 * 自己在 20 行内实现更可控，也避免多一个依赖。
 *
 * 规则：**不覆盖**已存在的进程环境变量（命令行传入的优先）。
 *
 * @param file .env 文件路径
 */
function loadEnvFile(file: string): void {
  const path = resolve(file);
  if (!existsSync(path)) return;

  const content = readFileSync(path, 'utf8');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    // 去掉成对的引号
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/** 已解析的环境变量（首次调用时初始化） */
let cached: Env | null = null;

/**
 * 读取并校验环境变量。
 *
 * @returns 校验通过的强类型环境变量对象
 * @throws 当必需项缺失或格式非法时抛出 ZodError（由调用方决定如何退出）
 */
export function getEnv(): Env {
  if (cached) return cached;

  loadEnvFile('.env');
  loadEnvFile('../../.env');

  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`环境变量校验失败：\n${issues}`);
  }

  // 相对路径按**仓库根**解析（而不是进程 cwd），保证从任何目录启动都落在同一处；
  // 绝对路径（如桌面端注入的 <userData>/workbench）原样使用。
  const rawDataDir = parsed.data.DATA_DIR;
  cached = {
    ...parsed.data,
    DATA_DIR: isAbsolute(rawDataDir) ? rawDataDir : resolve(REPO_ROOT, rawDataDir),
  };
  return cached;
}

/**
 * 生成一份可安全打印的配置摘要（用于启动日志）。
 *
 * @returns 脱敏后的配置项；AI Key 只保留尾部 4 位
 */
export function describeEnv(env: Env): Record<string, string | number> {
  const maskedKey = env.AI_API_KEY ? `****${env.AI_API_KEY.slice(-4)}` : '(未配置)';

  return {
    NODE_ENV: env.NODE_ENV,
    HOST: env.HOST,
    PORT: env.PORT,
    DATA_DIR: env.DATA_DIR,
    LOG_LEVEL: env.LOG_LEVEL,
    AI_PROVIDER: env.AI_PROVIDER,
    AI_MODEL: env.AI_MODEL,
    AI_API_KEY: maskedKey,
  };
}
