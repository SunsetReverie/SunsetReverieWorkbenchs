import { rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { closeDatabase, openDatabase } from '../src/db/client';
import { getDb, resetDb } from '../src/db';
import { migrate } from '../src/db/migrate';
import { sessions, settings, users } from '../src/db/schema';
import { ulid } from '../src/lib/ulid';

/**
 * 数据层可替换性验证（Phase 0 的必做项，详见 PLAN.md §2.2）。
 *
 * 验证「Drizzle ORM 1.0.0-rc.4 + node:sqlite」这条组合在**真实读写**下是否可用：
 * 插入 / 查询 / 更新 / 计数 / 原始 SQL 逃生舱 / 外键级联，逐项断言。
 *
 * 在独立的临时目录里跑，不碰真实业务库。
 *
 * 运行：pnpm --filter @workbench/server verify-data-layer
 */

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, '../migrations');
const tempDir = resolve(here, '../../../data/.verify-data-layer');

/**
 * 断言辅助：不满足条件直接抛错，让脚本以非 0 退出。
 *
 * 标注为 `asserts condition`，这样调用之后 TS 会把「可能 undefined」收窄，
 * 后续代码不必写 `!` 或重复判空。
 *
 * @param condition 断言条件
 * @param message 失败时的说明
 * @throws Error 条件为假时抛出
 */
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`断言失败：${message}`);
}

/**
 * 计时辅助。
 *
 * @param label 标签
 * @param fn 待执行的同步函数
 * @returns fn 的返回值
 */
function timed<T>(label: string, fn: () => T): T {
  const start = performance.now();
  const result = fn();
  const cost = (performance.now() - start).toFixed(2);
  console.log(`  · ${label} — ${cost}ms`);
  return result;
}

async function main(): Promise<void> {
  // 每次从干净状态开始，保证结果可复现
  rmSync(tempDir, { recursive: true, force: true });

  console.log('\n[1/6] 建库 + 迁移');
  const raw = openDatabase(tempDir);
  const applied = migrate(raw, migrationsDir);
  assert(applied.includes('0001_init'), '迁移 0001_init 应当被应用');
  console.log(`  · 已应用迁移：${applied.join(', ')}`);

  const db = getDb();
  const now = Date.now();
  const userId = ulid(now);

  console.log('\n[2/6] 插入（含唯一约束）');
  timed('insert users', () => {
    db.insert(users)
      .values({
        id: userId,
        username: 'local',
        passwordHash: 'deadbeef',
        passwordSalt: 'cafe',
        passwordParams: JSON.stringify({ N: 16384, r: 8, p: 1, keylen: 64 }),
        displayName: '本地用户',
        avatarText: 'X',
        createdAt: now,
        updatedAt: now,
      })
      .run();
  });

  // 唯一约束必须真的生效，否则 user 表会出现重复账号
  let uniqueViolation = false;
  try {
    db.insert(users)
      .values({
        id: ulid(now + 1),
        username: 'local',
        passwordHash: 'x',
        passwordSalt: 'y',
        passwordParams: '{}',
        createdAt: now,
        updatedAt: now,
      })
      .run();
  } catch {
    uniqueViolation = true;
  }
  assert(uniqueViolation, '重复 username 应当被唯一约束拦下');
  console.log('  · 唯一约束生效 ✓');

  console.log('\n[3/6] 查询');
  const found = timed('select ... where username', () =>
    db.select().from(users).where(eq(users.username, 'local')).limit(1).all(),
  );
  assert(found.length === 1, '应当查到 1 行');
  assert(found[0]?.displayName === '本地用户', 'displayName 应当正确回读');
  assert(found[0]?.lastLoginAt === null, '可空字段应当回读为 null');
  console.log(`  · 回读：${found[0]?.id} / ${found[0]?.username} / ${found[0]?.displayName}`);

  console.log('\n[4/6] 更新 + 布尔模式 + 计数');
  const sessionId = ulid(now + 2);
  db.insert(sessions)
    .values({
      id: sessionId,
      userId,
      tokenHash: 'hash-1',
      expiresAt: now + 86_400_000,
      rememberMe: true, // boolean 模式：写入应转成 1
      lastSeenAt: now,
      createdAt: now,
    })
    .run();

  db.update(users).set({ lastLoginAt: now, updatedAt: now }).where(eq(users.id, userId)).run();

  const afterUpdate = db.select().from(users).where(eq(users.id, userId)).limit(1).all();
  assert(afterUpdate[0]?.lastLoginAt === now, '更新后的 lastLoginAt 应当生效');

  const sessionRow = db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1).all();
  assert(sessionRow[0]?.rememberMe === true, 'boolean 模式字段应当回读为 true 而不是 1');
  console.log('  · boolean 模式（remember_me）回读为 true ✓');

  const counts = timed('count(*)', () =>
    db
      .select({ total: sql<number>`count(*)` })
      .from(users)
      .all(),
  );
  assert(counts[0]?.total === 1, 'count(*) 应当为 1');
  console.log(`  · count(*) = ${counts[0]?.total}`);

  console.log('\n[5/6] 外键级联删除（验证 PRAGMA foreign_keys 真的开了）');
  db.delete(users).where(eq(users.id, userId)).run();
  const remainingSessions = db.select().from(sessions).all();
  assert(remainingSessions.length === 0, '删除 user 后其 sessions 应当被级联删除');
  console.log('  · sessions 已随 user 级联删除 ✓');

  console.log('\n[6/6] settings KV（JSON 往返）');
  const payload = { theme: 'dark', glass: 'rich' };
  db.insert(settings)
    .values({ key: 'appearance', value: JSON.stringify(payload), updatedAt: now })
    .run();
  const settingRows = db
    .select()
    .from(settings)
    .where(eq(settings.key, 'appearance'))
    .limit(1)
    .all();
  const settingRow = settingRows[0];
  assert(settingRow !== undefined, 'settings 应当写入成功');
  assert(
    JSON.stringify(JSON.parse(settingRow.value)) === JSON.stringify(payload),
    'settings 的 JSON 应当往返一致',
  );
  console.log('  · JSON 往返一致 ✓');

  console.log('\n────────────────────────────────────────');
  console.log('结论：Drizzle 1.0.0-rc.4 + node:sqlite 在真实读写下可用');
  console.log('      （插入 / 查询 / 更新 / count / 布尔模式 / 外键级联 / JSON 往返 全部通过）');
  console.log('────────────────────────────────────────\n');

  closeDatabase();
  resetDb();
  rmSync(tempDir, { recursive: true, force: true });
}

main().catch((error: unknown) => {
  console.error('\n数据层验证失败：', error);
  closeDatabase();
  process.exitCode = 1;
});
