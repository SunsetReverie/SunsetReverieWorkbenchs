import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

/**
 * 服务器/Web 自动升级的纯逻辑。
 *
 * 这一层刻意不碰 `child_process`：版本比较、`.env` 解析、历史记录等都可以
 * 在不启动服务、不连外网的情况下单测。真正的 Git / systemd / pnpm 编排
 * 放在 `scripts/deploy-update.ts`，出问题时只看那一层的日志即可。
 */

/** 一次升级/回滚的记录，写入 `DATA_DIR/deploy-history.json` */
export interface DeployHistoryEntry {
  /** 切换前的提交哈希 */
  from: string;
  /** 切换后的提交哈希 */
  to: string;
  /** 目标标签（回滚时写 `rollback:<ref>`） */
  tag: string;
  /** ISO 时间 */
  at: string;
}

const HISTORY_FILE = 'deploy-history.json';
const HISTORY_LIMIT = 10;
const SEMVER_TAG = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/;

/**
 * 解析极简 `.env`。
 *
 * 规则与 `src/config/env.ts` 保持一致：注释跳过、成对引号去掉。
 * 这里不负责类型转换，只给升级流程提供 HOST / PORT / DATA_DIR 的原始值。
 */
export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};

  for (const rawLine of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eq = line.indexOf('=');
    if (eq <= 0) continue;

    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    result[key] = value;
  }

  return result;
}

/**
 * 读取升级相关的环境变量：`.env` 打底，进程环境变量覆盖。
 */
export function readDeployEnv(repoRoot: string): Record<string, string> {
  const envPath = join(repoRoot, '.env');
  const env = existsSync(envPath) ? parseEnvFile(readFileSync(envPath, 'utf8')) : {};

  for (const key of ['HOST', 'PORT', 'DATA_DIR'] as const) {
    const fromProcess = process.env[key];
    if (fromProcess !== undefined) env[key] = fromProcess;
  }

  return env;
}

interface ParsedVersionTag {
  parts: [number, number, number];
  prerelease: string;
}

/** 解析语义版本标签；非 semver 标签返回 null */
function parseVersionTag(tag: string): ParsedVersionTag | null {
  const match = SEMVER_TAG.exec(tag);
  if (!match) return null;

  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) return null;

  return {
    parts: [major, minor, patch],
    prerelease: /-([^+]+)/.exec(tag)?.[1] ?? '',
  };
}

/** 比较 semver 预发布段：数字标识按数值，数字标识低于非数字标识 */
function comparePrerelease(a: string, b: string): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const partsA = a.split('.');
  const partsB = b.split('.');
  for (let index = 0; index < Math.max(partsA.length, partsB.length); index += 1) {
    const left = partsA[index] ?? '';
    const right = partsB[index] ?? '';
    if (left === right) continue;

    const leftNumber = /^\d+$/.test(left) ? Number(left) : null;
    const rightNumber = /^\d+$/.test(right) ? Number(right) : null;

    if (leftNumber !== null && rightNumber !== null) return leftNumber - rightNumber;
    if (leftNumber !== null) return -1;
    if (rightNumber !== null) return 1;
    return left.localeCompare(right);
  }
  return 0;
}

/**
 * 比较版本标签。语义版本按数值比较；非语义版本排在后面并按字符串比较。
 *
 * `v1.2.3` 视为高于 `v1.2.3-beta.1`，且 `v1.2.3` 与 `1.2.3` 等价。
 */
export function compareVersionTags(a: string, b: string): number {
  const parsedA = parseVersionTag(a);
  const parsedB = parseVersionTag(b);

  if (!parsedA && !parsedB) return a.localeCompare(b);
  if (!parsedA) return -1;
  if (!parsedB) return 1;

  for (let index = 0; index < parsedA.parts.length; index += 1) {
    const left = parsedA.parts[index] ?? 0;
    const right = parsedB.parts[index] ?? 0;
    if (left !== right) return left - right;
  }
  return comparePrerelease(parsedA.prerelease, parsedB.prerelease);
}

function latestOf(tags: string[]): string | undefined {
  let latest: string | undefined;
  for (const tag of tags) {
    if (latest === undefined || compareVersionTags(tag, latest) > 0) latest = tag;
  }
  return latest;
}

/**
 * 自动升级默认只挑稳定版；只有仓库里全是预发布标签时才退回到预发布。
 *
 * 显式传标签仍然可以升级到 `v1.0.0-beta.1`，但定时任务不该把 beta 推到生产。
 */
export function pickLatestTag(tags: string[]): string | undefined {
  const candidates = tags.filter((tag) => tag.trim());
  const stable = candidates.filter((tag) => {
    const parsed = parseVersionTag(tag);
    return parsed ? parsed.prerelease === '' : !tag.includes('-');
  });
  return latestOf(stable.length > 0 ? stable : candidates);
}

/** 解析数据目录：相对路径按仓库根，绝对路径原样使用 */
export function resolveDataDir(repoRoot: string, env: Record<string, string>): string {
  const raw = env.DATA_DIR?.trim() || './data';
  return isAbsolute(raw) ? resolve(raw) : resolve(repoRoot, raw);
}

/**
 * 拼出健康检查地址。
 *
 * 服务器 `.env` 里的 `HOST=0.0.0.0` 是给反代/容器用的监听地址，
 * 本机探活必须换成回环地址，否则在部分系统上 `fetch('http://0.0.0.0')` 会被拦截。
 */
export function resolveHealthUrl(env: Record<string, string>, override?: string): string {
  const explicit = override?.trim();
  if (explicit) return explicit;

  const rawHost = env.HOST?.trim() || '127.0.0.1';
  const loopbackHost = rawHost === '0.0.0.0' || rawHost === '::' || rawHost === '[::]';
  const host = loopbackHost
    ? '127.0.0.1'
    : rawHost.includes(':') && !rawHost.startsWith('[')
      ? `[${rawHost}]`
      : rawHost;

  const parsedPort = Number(env.PORT ?? 3000);
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort < 65536 ? parsedPort : 3000;
  return `http://${host}:${port}/api/v1/system/health`;
}

/**
 * 解析服务管理命令。
 *
 * 不用 shell，所以不支持引号；路径里有空格时请通过 systemd 服务名间接调用，
 * 而不是把空格写进命令字符串。
 */
export function parseServiceCommand(value: string | undefined, fallback = ''): string[] {
  const raw = (value?.trim() ? value : fallback).trim();
  if (!raw) return [];
  return raw.split(/\s+/).filter(Boolean);
}

function isHistoryEntry(value: unknown): value is DeployHistoryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<DeployHistoryEntry>;
  return (
    typeof item.from === 'string' &&
    typeof item.to === 'string' &&
    typeof item.tag === 'string' &&
    typeof item.at === 'string'
  );
}

/** 读取升级历史；文件不存在时视为空，格式错误时明确报错而不是静默忽略 */
export function loadDeployHistory(dataDir: string): DeployHistoryEntry[] {
  const file = join(dataDir, HISTORY_FILE);
  if (!existsSync(file)) return [];

  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) {
    throw new Error(`${file} 不是数组，拒绝猜测历史内容`);
  }
  return parsed.filter(isHistoryEntry).slice(-HISTORY_LIMIT);
}

/** 追加一条升级历史，并限制最多保留最近 10 条 */
export function appendDeployHistory(
  dataDir: string,
  entry: DeployHistoryEntry,
): DeployHistoryEntry[] {
  mkdirSync(dataDir, { recursive: true });
  const entries = [...loadDeployHistory(dataDir), entry].slice(-HISTORY_LIMIT);
  const file = join(dataDir, HISTORY_FILE);
  writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`, 'utf8');
  return entries;
}
