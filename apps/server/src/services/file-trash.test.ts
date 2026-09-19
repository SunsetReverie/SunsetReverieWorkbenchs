import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@workbench/shared';
import * as fileRepo from '../repositories/file.repo';
import * as storage from '../lib/storage';
import * as fileService from './file.service';

/**
 * 文件回收站。
 *
 * 盯三件事：
 * 1. **边界**：恢复与彻底删除只作用于回收站里的东西 ——
 *    对未删除的文件调这两个操作必须报「不存在」，而不是静默成功；
 * 2. **「记录在、文件没了」**：磁盘文件丢失时恢复必须拒绝，
 *    否则恢复出来的会是一条打不开的记录，比不恢复更让人困惑；
 * 3. **彻底性**：彻底删除要磁盘与记录一起消失，清空要把释放的字节数算对。
 *
 * ⚠️ `DATA_DIR` 必须在这一文件**首次调用 `getEnv()` 之前**设好：
 * `getEnv()` 会缓存结果。因此这里在设完环境变量之后才动态加载被测模块，
 * 避免测试误伤真实数据目录。
 */

const sandbox = mkdtempSync(join(tmpdir(), 'wb-file-trash-'));

/** 沙箱里的数据目录 */
const DATA_DIR = join(sandbox, 'data');
mkdirSync(DATA_DIR, { recursive: true });

process.env.DATA_DIR = DATA_DIR;

const now = Date.now();

/**
 * 造一个文件：磁盘写真实字节 + 数据库插记录。
 *
 * @param id 文件 id（同时用作文件名前缀，便于按名搜索）
 * @param options 覆盖项
 * @returns 相对 uploads 的存储路径
 */
async function makeFile(
  id: string,
  options: { size?: number; deletedAt?: number; withDisk?: boolean } = {},
): Promise<string> {
  const storagePath = storage.buildStoragePath(id, 'txt', now);
  const size = options.size ?? 100;

  if (options.withDisk !== false) {
    const absolute = join(storage.uploadsRoot(), storagePath);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, Buffer.alloc(size, 'a'));
  }

  fileRepo.insert({
    id,
    name: `${id}.txt`,
    ext: 'txt',
    mime: 'text/plain',
    size,
    storagePath,
    checksum: `sha-${id}`,
    isStarred: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: options.deletedAt ?? null,
  });

  return storagePath;
}

beforeAll(async () => {
  const { openDatabase } = await import('../db/client');
  const { migrate } = await import('../db/migrate');
  const { fileURLToPath } = await import('node:url');
  const { dirname: dirOf, join: joinPath } = await import('node:path');

  // 打开后**保持连接**：repo/service 都走共享连接 getDb()，
  // 与 restore.service（自管连接）不同，这里不能在迁移完就关掉。
  // 被测模块用静态导入是安全的：它们在模块作用域里不调用 getEnv()/getDb()
  const db = openDatabase(DATA_DIR);
  migrate(db, joinPath(dirOf(fileURLToPath(import.meta.url)), '../../migrations'));
});

afterAll(async () => {
  const { closeDatabase } = await import('../db/client');
  closeDatabase();
  rmSync(sandbox, { recursive: true, force: true });
});

describe('回收站列表', () => {
  it('软删文件出现在回收站、未删除的不出现，且按删除时间倒序', async () => {
    await makeFile('trash-a', { deletedAt: now - 1000, size: 10 });
    await makeFile('trash-b', { deletedAt: now, size: 20 });
    await makeFile('live-1', { size: 30 });

    const result = fileService.listTrash({ page: 1, pageSize: 50 });

    expect(result.total).toBe(2);
    // 最近删的在前，用户最先看到的是「刚删错的东西」
    expect(result.list.map((file) => file.id)).toEqual(['trash-b', 'trash-a']);
    expect(result.list.map((file) => file.deletedAt)).toEqual([now, now - 1000]);
    // 未删除的文件绝不能混进回收站
    expect(result.list.some((file) => file.id === 'live-1')).toBe(false);
  });

  it('按文件名搜索只返回匹配项', async () => {
    await makeFile('trash-report', { deletedAt: now - 2000 });

    const result = fileService.listTrash({ page: 1, pageSize: 50, q: 'report' });

    expect(result.total).toBe(1);
    expect(result.list[0]?.name).toBe('trash-report.txt');
  });
});

describe('恢复', () => {
  it('恢复后离开回收站、回到主列表，磁盘文件原样保留', async () => {
    const storagePath = await makeFile('trash-restore', { deletedAt: now - 500, size: 64 });

    const restored = await fileService.restoreFile('trash-restore');

    expect(fileRepo.findById('trash-restore')?.deletedAt).toBeNull();
    expect(fileRepo.findTrashedById('trash-restore')).toBeNull();
    expect(restored.id).toBe('trash-restore');
    // 恢复只改记录，不动文件本体
    expect(await storage.statStoredFile(storagePath)).toBe(64);
  });

  it('磁盘文件已丢失：拒绝恢复，记录留在回收站', async () => {
    await makeFile('trash-orphan', { deletedAt: now - 500, withDisk: false });

    const error = await fileService.restoreFile('trash-orphan').catch((e: unknown) => e);

    expect((error as { code: number }).code).toBe(ERROR_CODES.STORAGE_ERROR);
    // 记录原封不动地留在回收站，用户还能看到并决定怎么处理
    expect(fileRepo.findTrashedById('trash-orphan')).not.toBeNull();
  });

  it('对未删除的文件恢复：NOT_FOUND（恢复只作用于回收站）', async () => {
    await makeFile('live-2', {});

    const error = await fileService.restoreFile('live-2').catch((e: unknown) => e);

    expect((error as { code: number }).code).toBe(ERROR_CODES.NOT_FOUND);
  });
});

describe('彻底删除', () => {
  it('磁盘与数据库记录一起消失', async () => {
    const storagePath = await makeFile('trash-purge', { deletedAt: now - 500, size: 128 });

    await fileService.purgeFile('trash-purge');

    expect(fileRepo.findTrashedById('trash-purge')).toBeNull();
    expect(await storage.statStoredFile(storagePath)).toBeNull();
  });

  it('对未删除的文件彻底删除：NOT_FOUND', async () => {
    await makeFile('live-3', {});

    const error = await fileService.purgeFile('live-3').catch((e: unknown) => e);

    expect((error as { code: number }).code).toBe(ERROR_CODES.NOT_FOUND);
    // 未删除的文件必须毫发无损
    expect(fileRepo.findById('live-3')).not.toBeNull();
  });
});

describe('清空回收站', () => {
  it('删光所有软删文件并返回释放字节数，未删除的不受影响', async () => {
    // 自包含：先记录基准（数量与磁盘字节），避免依赖前面用例留下的状态。
    // 注意 DTO 不暴露内部 storagePath，算磁盘字节要用 repo 的原始行
    const beforeList = fileService.listTrash({ page: 1, pageSize: 100 });
    const beforeFreed = (
      await Promise.all(
        fileRepo.listAllTrashed().map((row) => storage.statStoredFile(row.storagePath)),
      )
    ).reduce<number>((sum, size) => sum + (size ?? 0), 0);

    await makeFile('trash-e1', { deletedAt: now - 900, size: 100 });
    await makeFile('trash-e2', { deletedAt: now - 800, size: 200 });
    await makeFile('live-4', { size: 400 });

    const result = await fileService.emptyTrash();

    expect(result.removed).toBe(beforeList.total + 2);
    expect(result.freedBytes).toBe(beforeFreed + 300);
    expect(fileService.listTrash({ page: 1, pageSize: 100 }).total).toBe(0);
    expect(fileRepo.findById('live-4')).not.toBeNull();
  });
});
