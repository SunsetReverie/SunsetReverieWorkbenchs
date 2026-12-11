import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  appendDeployHistory,
  loadDeployHistory,
  parseServiceCommand,
  pickLatestTag,
  readDeployEnv,
  resolveDataDir,
  resolveHealthUrl,
} from '../src/services/deploy-update';

/**
 * 服务器/Web 自动升级入口。
 *
 *   pnpm deploy:check                   # 只看有没有新标签
 *   pnpm deploy:check --json            # 给脚本/监控用
 *   pnpm deploy:update --yes            # 升到最新标签
 *   pnpm deploy:update v0.2.0 --yes     # 升到指定标签
 *   pnpm deploy:rollback --yes          # 回到上一次升级前的提交
 *
 * 这是「秒级重启」形态的升级：备份 → 停服 → 切版本 → 安装/构建 → 起服 → 健康检查，
 * 任何一步失败都自动切回旧提交。它不试图在进程内替换 Node 模块 ——
 * 会话、定时器、SQLite 连接与迁移状态都无法可靠热替换。
 */

const REPO_ROOT = process.env.WORKBENCH_REPO_ROOT
  ? resolve(process.env.WORKBENCH_REPO_ROOT)
  : process.cwd();

function formatError(error: unknown): string {
  if (error && typeof error === 'object' && 'stderr' in error) {
    const stderr = (error as { stderr?: Buffer | string }).stderr;
    if (stderr) return String(stderr).trim();
  }
  return error instanceof Error ? error.message : String(error);
}

function capture(command: string, args: string[]): string {
  try {
    return execFileSync(command, args, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    throw new Error(`${command} ${args.join(' ')} 失败：${formatError(error)}`, { cause: error });
  }
}

function captureOptional(command: string, args: string[]): string | null {
  try {
    return capture(command, args);
  } catch {
    return null;
  }
}

function run(command: string, args: string[], label: string): void {
  const result = spawnSync(command, args, { cwd: REPO_ROOT, stdio: 'inherit' });
  if (result.error) throw new Error(`${label}失败：${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`${label}失败：退出码 ${result.status ?? '未知'}`);
  }
}

function runParts(parts: string[], label: string): void {
  const [command, ...args] = parts;
  if (!command) return;
  run(command, args, label);
}

function remoteName(): string {
  return process.env.WORKBENCH_GIT_REMOTE?.trim() || 'origin';
}

function pnpmCommand(): string {
  return process.env.WORKBENCH_PNPM?.trim() || 'pnpm';
}

function targetFrom(args: string[]): string | undefined {
  return args.find((arg) => !arg.startsWith('--'));
}

function requireYes(args: string[]): void {
  if (!args.includes('--yes')) {
    throw new Error('这是会切换生产版本并重启服务的操作，请显式加 --yes 确认');
  }
}

function assertGitRepo(): void {
  if (capture('git', ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    throw new Error(`${REPO_ROOT} 不是 Git 工作区，无法使用标签升级`);
  }
}

function assertCleanWorktree(): void {
  const dirty = capture('git', ['status', '--porcelain', '--untracked-files=no']);
  if (dirty) {
    throw new Error(`工作区有未提交改动，拒绝升级：\n${dirty}\n请先提交或暂存后再试`);
  }
}

function assertServiceConfigured(): void {
  if (serviceParts('stop').length === 0 || serviceParts('start').length === 0) {
    throw new Error(
      '未配置服务管理命令。请设置 WORKBENCH_SERVICE=workbench（默认），' +
        '或显式设置 WORKBENCH_SERVICE_STOP / WORKBENCH_SERVICE_START。',
    );
  }
}

function serviceParts(action: 'stop' | 'start'): string[] {
  const service = process.env.WORKBENCH_SERVICE?.trim() ?? 'workbench';
  const overrideKey = action === 'stop' ? 'WORKBENCH_SERVICE_STOP' : 'WORKBENCH_SERVICE_START';
  const fallback = service ? `sudo -n systemctl ${action} ${service}` : '';
  return parseServiceCommand(process.env[overrideKey], fallback);
}

function assertRefExists(ref: string): void {
  capture('git', ['rev-parse', '--verify', `${ref}^{commit}`]);
}

function currentTag(): string | null {
  return captureOptional('git', ['describe', '--tags', '--exact-match', 'HEAD']);
}

function fetchTags(): string[] {
  capture('git', ['fetch', '--tags', '--prune', remoteName()]);
  return capture('git', ['tag', '--list'])
    .split('\n')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function checkout(ref: string): void {
  capture('git', ['checkout', ref]);
}

function installAndBuild(): void {
  const pnpm = pnpmCommand();
  run(pnpm, ['install', '--frozen-lockfile'], '安装依赖');
  run(pnpm, ['build'], '构建前端');
}

function backup(): void {
  run(pnpmCommand(), ['backup'], '备份数据');
}

const envPath = join(REPO_ROOT, '.env');

function snapshotEnv(): Buffer | null {
  return existsSync(envPath) ? readFileSync(envPath) : null;
}

function restoreEnv(snapshot: Buffer | null): void {
  const current = existsSync(envPath) ? readFileSync(envPath) : null;
  if (snapshot === null) {
    if (current !== null) unlinkSync(envPath);
    return;
  }
  if (!current || !snapshot.equals(current)) writeFileSync(envPath, snapshot);
}

async function waitForHealth(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        const body = (await response.json()) as { code?: unknown; data?: { status?: unknown } };
        if (body.code === 0 && body.data?.status === 'ok') return true;
      }
    } catch {
      // 服务刚启动时连接被拒是常态，继续等下一次探测
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  return false;
}

function healthTimeout(): number {
  const parsed = Number(process.env.WORKBENCH_HEALTH_TIMEOUT_MS ?? 30_000);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30_000;
}

async function check(args: string[]): Promise<void> {
  assertGitRepo();

  const tags = fetchTags();
  const latest = pickLatestTag(tags);
  const revision = capture('git', ['rev-parse', '--short', 'HEAD']);
  const tag = currentTag();
  const current = tag ?? revision;

  const result = {
    current,
    revision,
    latest: latest ?? null,
    updateAvailable: latest !== undefined && latest !== tag,
  };

  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(`当前版本：${current}`);
  console.log(`最新版本：${latest ?? '（仓库没有版本标签）'}`);
  console.log(result.updateAvailable ? '状态：有新版本可升级' : '状态：已是最新版本');
}

async function apply(args: string[]): Promise<void> {
  requireYes(args);
  assertGitRepo();
  assertCleanWorktree();
  assertServiceConfigured();

  const env = readDeployEnv(REPO_ROOT);
  const healthUrl = resolveHealthUrl(env, process.env.WORKBENCH_HEALTH_URL);
  const dataDir = resolveDataDir(REPO_ROOT, env);
  const tags = fetchTags();
  const target = targetFrom(args) ?? pickLatestTag(tags);

  if (!target) throw new Error('仓库没有可用版本标签，无法自动升级；也可用 pnpm 发布包手工更新');
  assertRefExists(target);

  const from = capture('git', ['rev-parse', 'HEAD']);
  const fromTag = currentTag();
  const envSnapshot = snapshotEnv();

  console.log(`准备升级：${fromTag ?? from.slice(0, 7)} → ${target}`);
  console.log(`数据目录：${dataDir}（不会改动）`);
  console.log(`配置：${existsSync(envPath) ? '.env 原样保留' : '未发现 .env'}`);
  console.log('');

  backup();
  runParts(serviceParts('stop'), '停止服务');

  try {
    checkout(target);
    const to = capture('git', ['rev-parse', 'HEAD']);
    installAndBuild();
    restoreEnv(envSnapshot);
    runParts(serviceParts('start'), '启动服务');

    if (!(await waitForHealth(healthUrl, healthTimeout()))) {
      throw new Error(`健康检查未通过：${healthUrl}`);
    }

    appendDeployHistory(dataDir, {
      from,
      to,
      tag: target,
      at: new Date().toISOString(),
    });
    console.log(`\n✓ 升级完成：${target}`);
  } catch (error) {
    console.error(`\n升级失败：${formatError(error)}`);
    console.error('开始自动回滚…');

    try {
      runParts(serviceParts('stop'), '停止服务');
      checkout(from);
      installAndBuild();
      restoreEnv(envSnapshot);
      runParts(serviceParts('start'), '启动服务');

      if (await waitForHealth(healthUrl, healthTimeout())) {
        console.error(`✓ 已回滚到 ${fromTag ?? from.slice(0, 7)}`);
      } else {
        console.error(`✗ 回滚后健康检查仍未通过：${healthUrl}`);
        console.error('请立即查看服务日志，并用更新前的备份执行 pnpm restore。');
      }
    } catch (rollbackError) {
      console.error(`✗ 自动回滚失败：${formatError(rollbackError)}`);
      console.error('请手工切回旧版本，并用更新前的备份执行 pnpm restore。');
    }

    process.exitCode = 1;
  }
}

async function rollback(args: string[]): Promise<void> {
  requireYes(args);
  assertGitRepo();
  assertCleanWorktree();
  assertServiceConfigured();

  const env = readDeployEnv(REPO_ROOT);
  const healthUrl = resolveHealthUrl(env, process.env.WORKBENCH_HEALTH_URL);
  const dataDir = resolveDataDir(REPO_ROOT, env);
  const history = loadDeployHistory(dataDir);
  const target = targetFrom(args) ?? history.at(-1)?.from;

  if (!target) {
    throw new Error('没有找到上一次升级记录，请显式指定要回滚到的标签或提交');
  }
  assertRefExists(target);

  const from = capture('git', ['rev-parse', 'HEAD']);
  console.log(`准备回滚：${from.slice(0, 7)} → ${target}`);
  console.log(`数据目录：${dataDir}（不会改动）\n`);

  backup();
  runParts(serviceParts('stop'), '停止服务');

  try {
    checkout(target);
    const to = capture('git', ['rev-parse', 'HEAD']);
    installAndBuild();
    runParts(serviceParts('start'), '启动服务');

    if (!(await waitForHealth(healthUrl, healthTimeout()))) {
      throw new Error(`健康检查未通过：${healthUrl}`);
    }

    appendDeployHistory(dataDir, {
      from,
      to,
      tag: `rollback:${target}`,
      at: new Date().toISOString(),
    });
    console.log(`\n✓ 回滚完成：${target}`);
  } catch (error) {
    console.error(`\n回滚失败：${formatError(error)}`);
    console.error(`请手工处理：git checkout ${from} && pnpm install && pnpm build`);

    try {
      checkout(from);
      runParts(serviceParts('start'), '启动服务');
    } catch (rescueError) {
      console.error(`✗ 救援启动也失败：${formatError(rescueError)}`);
    }

    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);

  switch (command) {
    case 'check':
      await check(args);
      return;
    case 'apply':
      await apply(args);
      return;
    case 'rollback':
      await rollback(args);
      return;
    default:
      console.log('用法：deploy-update <check|apply|rollback> [版本] [--yes] [--json]');
      process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(formatError(error));
  process.exitCode = 1;
});
