import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bufferEntry, writeTarGz } from '../lib/tar';
import * as restoreService from './restore.service';

/**
 * 恢复。
 *
 * 这个文件盯的是**拒绝的能力**，而不是「能不能恢复成功」。
 *
 * 理由很实际：恢复成功与否，用户在跑一次命令后立刻就知道；
 * 而「该拒绝的时候有没有拒绝」是**沉默**的 —— 一个校验漏掉的实现
 * 平时完全正常，只有在包坏了或被人改过的那一次才会把坏数据盖上去，
 * 而那正是用户唯一没有退路的时刻。
 *
 * ⚠️ `DATA_DIR` 必须在这一文件**首次调用 `getEnv()` 之前**设好：
 * `getEnv()` 会缓存结果。因此这里用动态 import 在设完环境变量之后
 * 才加载被测模块，避免测试误伤真实数据目录。
 */

const sandbox = mkdtempSync(join(tmpdir(), 'wb-restore-svc-'));

/** 沙箱里的数据目录 */
const DATA_DIR = join(sandbox, 'data');
mkdirSync(join(DATA_DIR, 'backups'), { recursive: true });

process.env.DATA_DIR = DATA_DIR;

/**
 * 沙箱里的「现状」数据库内容。
 *
 * 被测模块用**静态导入**即可：`restore.service` 在模块作用域里
 * 并没有调用 `getEnv()`（都在函数体内），所以下面的 `process.env.DATA_DIR`
 * 一定先于第一次读取生效。
 */
let liveDbBuffer: Buffer;

const now = Date.now();

/**
 * 造一个备份包。
 *
 * @param name 文件名
 * @param options 覆盖项
 * @returns 归档绝对路径
 */
async function makeBackup(
  name: string,
  options: {
    dbBuffer?: Buffer;
    manifestSha?: string;
    omitManifest?: boolean;
    omitDb?: boolean;
    badJson?: boolean;
  } = {},
): Promise<string> {
  const dbBuffer = options.dbBuffer ?? liveDbBuffer;
  const sha =
    options.manifestSha ??
    createHash('sha256')
      .update(options.dbBuffer ?? liveDbBuffer)
      .digest('hex');

  const manifest = {
    version: '0.1.0',
    createdAt: now,
    counts: { notes: 1 },
    dbSha256: sha,
    dbBytes: dbBuffer.length,
    filesCount: 0,
    filesBytes: 0,
  };

  const entries = [];

  if (!options.omitManifest) {
    entries.push(
      bufferEntry(
        'manifest.json',
        Buffer.from(options.badJson ? '{ 这不是 JSON' : JSON.stringify(manifest, null, 2), 'utf8'),
        now,
      ),
    );
  }
  if (!options.omitDb) entries.push(bufferEntry('app.db', dbBuffer, now));

  const path = join(DATA_DIR, 'backups', name);
  await writeTarGz(path, entries);
  return path;
}

beforeAll(async () => {
  // 造一个「真实的」app.db 作为沙箱里的现状：先跑一遍迁移，否则没有表
  const { openDatabase, closeDatabase } = await import('../db/client');
  const { migrate } = await import('../db/migrate');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join: joinPath } = await import('node:path');

  const db = openDatabase(DATA_DIR);
  migrate(db, joinPath(dirname(fileURLToPath(import.meta.url)), '../../migrations'));

  db.prepare(
    'INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?,?,?,?,?)',
  ).run('note-1', '沙箱里的笔记', '正文', now, now);

  closeDatabase();

  liveDbBuffer = readFileSync(join(DATA_DIR, 'app.db'));
});

afterAll(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe('inspectBackup：先全部校验，再动任何东西', () => {
  it('合法包：校验通过并给出摘要', async () => {
    const path = await makeBackup('ok.tar.gz');
    const result = await restoreService.inspectBackup(path);

    expect(result.dbMatches).toBe(true);
    expect(result.manifest.dbBytes).toBe(liveDbBuffer.length);
    expect(result.uploadsCount).toBe(0);
  });

  it('★ 校验和不符时如实报告 dbMatches=false（而不是抛错或当作通过）', async () => {
    /*
     * 调用方要能区分「包坏了」与「包没问题」——
     * 恢复流程靠这个标志决定要不要覆盖数据。
     */
    const path = await makeBackup('bad-sha.tar.gz', { manifestSha: 'f'.repeat(64) });
    const result = await restoreService.inspectBackup(path);

    expect(result.dbMatches).toBe(false);
  });

  it('缺 manifest 的文件报错', async () => {
    const path = await makeBackup('no-manifest.tar.gz', { omitManifest: true });

    await expect(restoreService.inspectBackup(path)).rejects.toThrow(/没有 manifest/);
  });

  it('缺 app.db 的文件报错', async () => {
    const path = await makeBackup('no-db.tar.gz', { omitDb: true });

    await expect(restoreService.inspectBackup(path)).rejects.toThrow(/没有 app\.db/);
  });

  it('manifest 不是合法 JSON 时报错', async () => {
    const path = await makeBackup('bad-json.tar.gz', { badJson: true });

    await expect(restoreService.inspectBackup(path)).rejects.toThrow(/不是合法 JSON/);
  });
});

describe('★ restoreBackup 的拒绝能力', () => {
  it('校验和不符 → 抛错，且**线上数据一个字节都没动**', async () => {
    const before = readFileSync(join(DATA_DIR, 'app.db'));

    const path = await makeBackup('reject.tar.gz', { manifestSha: 'a'.repeat(64) });

    await expect(restoreService.restoreBackup(path, join(sandbox, 'migrations'))).rejects.toThrow(
      /已中止，未改动任何数据/,
    );

    // 这是本文件最要紧的一条断言：拒绝之后，原库必须与之前逐字节相同
    expect(readFileSync(join(DATA_DIR, 'app.db')).equals(before)).toBe(true);
  });

  it('★ 拒绝时不会留下 .bak 或暂存目录（失败必须是无痕的）', async () => {
    /*
     * 「失败无痕」很实际：如果拒绝一次就留下一个 .bak，
     * 用户试几次之后目录里会堆一排不知该信哪个的旧库。
     */
    const path = await makeBackup('reject-2.tar.gz', { manifestSha: 'b'.repeat(64) });

    await expect(restoreService.restoreBackup(path, join(sandbox, 'migrations'))).rejects.toThrow();

    const leftovers = readFileSync(join(DATA_DIR, 'app.db'));
    expect(leftovers.length).toBeGreaterThan(0);

    const { readdirSync } = await import('node:fs');
    const names = readdirSync(DATA_DIR);
    expect(names.filter((name) => name.startsWith('app.db.bak-'))).toEqual([]);
    expect(names.filter((name) => name.startsWith('.restore-'))).toEqual([]);
  });
});

describe('listRestorableBackups', () => {
  it('只列出 .tar.gz，且最新的排在前面', async () => {
    writeFileSync(join(DATA_DIR, 'backups', 'not-a-backup.txt'), 'x');

    const names = await restoreService.listRestorableBackups();

    expect(names.every((name) => name.endsWith('.tar.gz'))).toBe(true);
    expect([...names].sort().reverse()).toEqual(names);
  });
});
