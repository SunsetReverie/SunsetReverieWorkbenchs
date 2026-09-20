import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { AppFastify } from '../app';

/**
 * 前端构建产物目录（`apps/web/dist`）。
 *
 * 与 `config/env.ts` 计算 REPO_ROOT 同理：启动时的工作目录可能是**包目录**
 * （`pnpm --filter @workbench/server start`），按 cwd 解相对路径会指向
 * `apps/server/web/dist` 这种不存在的位置。
 */
/**
 * 解析前端构建产物目录。
 *
 * 两条来源，按可靠性排序：
 * 1. 环境变量 `WEB_DIST`（打包形态注入绝对路径）；
 * 2. 由源码位置推算 —— 与 `config/env.ts` 算 REPO_ROOT 同理，**不能按 cwd**：
 *    `pnpm --filter @workbench/server start` 的工作目录是包目录，
 *    按 cwd 解相对路径会指向 `apps/server/web/dist` 这种不存在的位置。
 *
 * @returns dist 目录绝对路径；无法确定时返回 null
 */
function resolveWebDist(): string | null {
  const injected = process.env.WEB_DIST;
  if (injected !== undefined && injected !== '') return injected;

  try {
    return resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/dist');
  } catch {
    // 打包成 CJS 后 import.meta.url 为空（桌面端内置服务就是这么跑的）：
    // 那种形态下前端由桌面端自己提供，这里本就不需要托管，静默退化为「仅 API」
    return null;
  }
}

/** Vite 带内容哈希的产物目录（文件名变了 URL 就变，可以放心长缓存） */
const HASHED_DIR = `${sep}assets${sep}`;

/** 带哈希产物的缓存时长：一年 + immutable */
const HASHED_MAX_AGE = 31536000;

/**
 * 把前端构建产物挂到后端（`pnpm build` 之后即可「只启动后端」使用完整界面）。
 *
 * 未构建时**不报错**、只给一条可操作的警告：此时退化为「仅有 API」，
 * 与接线前的行为完全一致 —— 单独跑后端调试接口（curl / 测试）不该被拦住。
 *
 * 与 Vite dev server 并存无冲突：dev 下前端在 5173，这里只是额外让 3000
 * 也能提供构建版页面，方便不启 Vite 时直接看整体效果。
 *
 * @param app Fastify 实例
 * @returns 是否挂载成功（调用方据此决定 404 兜底要不要回落 SPA 入口）
 */
export function registerStaticSite(app: AppFastify): boolean {
  const webDist = resolveWebDist();
  if (webDist === null) return false;

  const indexHtml = join(webDist, 'index.html');

  if (!existsSync(indexHtml)) {
    app.log.warn(
      { dir: webDist },
      '未找到前端构建产物，本次仅提供 API —— 需要完整界面请先执行 pnpm build',
    );
    return false;
  }

  void app.register(fastifyStatic, {
    root: webDist,

    /**
     * 缓存策略按「文件名是否带内容哈希」分开：
     * - `assets/*` 带哈希 → 长缓存，前端发版后 URL 变化，天然不失效；
     * - 其余（index.html、favicon 等）→ no-cache，否则用户会一直拿到旧壳。
     *
     * 这里用 Fastify 的 `reply.header()` 而不是原生 `setHeader()`：
     * 该回调的类型签名给的是 FastifyReply（见 @fastify/static types）。
     */
    setHeaders(reply, path) {
      const cacheControl = path.includes(HASHED_DIR)
        ? `public, max-age=${HASHED_MAX_AGE}, immutable`
        : 'no-cache';
      reply.header('Cache-Control', cacheControl);
    },
  });

  app.log.info({ dir: webDist }, '前端静态站点已挂载 —— 访问根路径即为完整界面');
  return true;
}
