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
/**
 * 解析仓库根目录。
 *
 * 优先读 `WORKBENCH_REPO_ROOT`：**打包后的 CJS 产物里 `import.meta.url` 是空的**
 * （esbuild 在 CJS 格式下会把 `import.meta` 置空），而桌面端的内置服务正是以
 * 打包产物运行的 —— 不注入的话这一行会直接抛错，整个服务起不来。
 *
 * 回退到源码位置，让 dev 与 Web 形态的行为保持原样、零改动。
 *
 * @returns 仓库根绝对路径
 */
function resolveRepoRoot(): string {
  const injected = process.env.WORKBENCH_REPO_ROOT;
  if (injected !== undefined && injected !== '') return injected;

  try {
    return resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
  } catch {
    return process.cwd();
  }
}

const REPO_ROOT = resolveRepoRoot();

/**
 * 布尔开关（`.env` 里只能写 `true` 或 `false`）。
 *
 * 刻意**不用** `z.coerce.boolean()`：它是 `Boolean(value)`，而字符串 `"false"`
 * 是**真值** —— 配置里写 false 却生效为 true，属于最难排查的一类静默失败
 * （典型症状：以为关掉了某项保护，其实一直开着；或反之）。
 *
 * @param defaultValue 未配置时的取值
 * @returns 解析为布尔的环境变量 schema
 */
function boolFlag(defaultValue: 'true' | 'false') {
  return z
    .enum(['true', 'false'], { message: '只能是 true 或 false' })
    .default(defaultValue)
    .transform((value) => value === 'true');
}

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
  /**
   * 监听端口。
   *
   * `0` 是合法值：表示**由系统分配一个空闲端口** —— 桌面端的内置服务用它
   * 避免与用户机器上的其他进程（含另一个开发服务）冲突。
   * 实际端口由服务启动后回传父进程（见 `index.ts`），父窗口据此加载页面。
   */
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  /** 运行期数据目录（数据库 / 附件 / 备份 / 日志） */
  DATA_DIR: z.string().default('./data'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  /**
   * 会话 Cookie 是否带 `Secure`。
   *
   * 默认 `false`，因为本机是 `http://127.0.0.1` ——
   * 带 `Secure` 的 Cookie 在 HTTP 下浏览器**根本不会发送**，
   * 症状是「登录成功，但点下一页又回到登录页」，极易被误判成会话 bug。
   *
   * 部署到 HTTPS（由反代终止 TLS）后应置 `true`：
   * 否则浏览器在明文请求里也会带上会话 Cookie。
   */
  COOKIE_SECURE: boolFlag('false'),

  /**
   * 桌面端救援标记。
   *
   * 为 `true` 时服务**不监听端口**，只做一件事：备份当前数据 → 清空数据库 → 退出。
   * 由主进程在「本机重置账户」时注入，与 DATA_DIR / MIGRATIONS_DIR 走同一通道，
   * 免得为一次性动作再引入一套参数解析。
   */
  RESCUE_RESET: boolFlag('false'),

  /**
   * 是否信任反向代理传来的客户端地址（`X-Forwarded-For`）。
   *
   * 默认 `false`：直连场景下开启等于**允许客户端随便伪造 IP** ——
   * 登录失败退避是按 IP 计数的，伪造 IP 即可绕过退避、无限次试密码。
   *
   * 放在 Nginx / Caddy 之后时置 `true`，`request.ip` 才会是真实来访地址
   * （日志、退避、限流才有意义）。
   */
  TRUST_PROXY: boolFlag('false'),

  /**
   * **额外**允许跨源访问的来源，逗号分隔；默认空。
   *
   * 桌面端的来源（`app://workbench`）由服务端**始终放行**，不需要写在这里
   * （见 `app.ts` 的 CORS 段）：那是官方支持的使用方式，不该要求使用者
   * 额外配一个环境变量才能登录。
   *
   * 这里用于其它自建客户端 / 自定义域名 —— 填**具体来源**而不是 `*`：
   * 虽然 Bearer 方案不需要凭证模式，但也没有理由让任意站点能读接口响应。
   */
  CORS_ORIGINS: z.string().default(''),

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
    // 部署形态相关的两项也打出来：排查「Cookie 不生效」「IP 全是代理地址」时
    // 第一眼就要看它们，不该让人再去翻 .env
    COOKIE_SECURE: String(env.COOKIE_SECURE),
    TRUST_PROXY: String(env.TRUST_PROXY),
    AI_PROVIDER: env.AI_PROVIDER,
    AI_MODEL: env.AI_MODEL,
    AI_API_KEY: maskedKey,
  };
}
