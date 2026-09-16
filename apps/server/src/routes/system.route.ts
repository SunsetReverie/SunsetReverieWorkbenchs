import { ResetDataInput, RevealInput } from '@workbench/shared';
import type { AppFastify } from '../app';
import { ok, okEmpty } from '../lib/response';
import { requireAuth } from '../plugins/auth';
import * as backupService from '../services/backup.service';
import * as systemService from '../services/system.service';

/**
 * 系统路由（设置页的「数据与备份」面板靠它）。
 *
 * 三个端点都直接触碰磁盘，因此每一个都把「能做什么」限制成枚举：
 * 打开目录只接受枚举名、清空只接受固定口令。
 *
 * @param app Fastify 实例（已挂载 /api/v1 前缀）
 */
export async function systemRoutes(app: AppFastify): Promise<void> {
  /** 系统信息（路径、环境、Key 掩码、存储占用） */
  app.get('/system/info', { preHandler: requireAuth }, async () =>
    ok(await systemService.getSystemInfo()),
  );

  /** 备份列表 */
  app.get('/system/backups', { preHandler: requireAuth }, async () =>
    ok(await backupService.listBackups()),
  );

  /**
   * 立即执行一次备份。
   *
   * 备份是纯读操作 + 写新文件，不改动现有数据，因此不需要二次确认；
   * 真正危险的是「恢复」与「清空」，那两者不在接口上开放（见下）。
   */
  app.post('/system/backup', { preHandler: requireAuth }, async () => {
    const result = await systemService.runBackup();
    return ok({
      entry: result.entry,
      pruned: result.pruned,
      total: result.total,
    });
  });

  /** 在文件管理器中打开某个目录（只接受枚举名） */
  app.post(
    '/system/reveal',
    { preHandler: requireAuth, schema: { body: RevealInput } },
    async (request) => {
      await systemService.revealDirectory(request.body.target);
      return okEmpty();
    },
  );

  /**
   * 清空全部业务数据（危险操作）。
   *
   * ⚠️ **不提供「从备份恢复」的接口**，这是刻意的：
   * 恢复要求进程处于只读或停止状态（否则新旧数据会在同一个连接里打架），
   * 而且覆盖线上库是不可逆的。它有明确的命令行流程（见文档 §6.3），
   * 不该被做成一个按钮 —— 一个误触就没了的数据，不值得为省事而冒险。
   */
  app.post(
    '/system/reset-data',
    { preHandler: requireAuth, schema: { body: ResetDataInput } },
    async () => ok(await systemService.resetData()),
  );
}
