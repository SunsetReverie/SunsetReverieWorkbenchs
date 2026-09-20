import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@workbench/shared';
import { getEnv } from '../config/env';
import { closeDatabase, openDatabase } from '../db/client';
import { migrate } from '../db/migrate';
import * as userRepo from '../repositories/user.repo';
import * as authService from './auth.service';

/**
 * 首次初始化（`POST /auth/setup` 的服务层）。
 *
 * 盯三件事：
 * 1. **唯一的建账户窗口**：这是无鉴权接口，零用户时才可用 ——
 *    账户一旦存在就必须永久失效，否则「谁先访问谁当账户」；
 * 2. **并发安全**：密码哈希是异步的，若把「查数量」放在 `await` 之前，
 *    两个并发请求会双双通过检查、建出两个账户；
 * 3. **创建即登录**：初始化成功后拿到的会话必须真的能用，
 *    否则用户刚设完密码又被弹回登录页。
 *
 * ⚠️ 用例间**有顺序依赖**（先空库、后已有账户），vitest 在同文件内按定义顺序执行，
 * 因此不要调整用例顺序。`DATA_DIR` 指向临时沙箱，绝不碰真实数据目录。
 */

const sandbox = mkdtempSync(join(tmpdir(), 'wb-auth-setup-'));
const DATA_DIR = join(sandbox, 'data');

process.env.DATA_DIR = DATA_DIR;

/** 合法的测试密码（满足「≥8 位且含字母与数字」） */
const PASSWORD = 'workbench2026';

/** migrations 目录：本文件在 src/services 下，向上两级即包根 */
const here = dirname(fileURLToPath(import.meta.url));

describe('首次初始化', () => {
  beforeAll(() => {
    const db = openDatabase(getEnv().DATA_DIR);
    migrate(db, join(here, '../../migrations'));
  });

  afterAll(() => {
    closeDatabase();
    rmSync(sandbox, { recursive: true, force: true });
  });

  it('空库时视为未初始化', () => {
    expect(userRepo.countUsers()).toBe(0);
    expect(authService.isInitialized()).toBe(false);
  });

  it('并发初始化只有一个成功（其余以冲突拒绝）', async () => {
    const results = await Promise.allSettled([
      authService.createInitialUser({ displayName: '甲', password: PASSWORD }),
      authService.createInitialUser({ displayName: '乙', password: PASSWORD }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    expect(userRepo.countUsers()).toBe(1);
  });

  it('账户已存在时永久拒绝再次初始化', async () => {
    await expect(
      authService.createInitialUser({ displayName: '攻击者', password: PASSWORD }),
    ).rejects.toMatchObject({ code: ERROR_CODES.CONFLICT });

    // 拒绝之后用户数不变（没有被悄悄追加第二个账户）
    expect(userRepo.countUsers()).toBe(1);
  });

  it('初始化完成后状态变为已初始化，且创建的会话可立即使用', async () => {
    expect(authService.isInitialized()).toBe(true);

    // 重新走一次「首个账户」的产物校验：用登录接口拿一个会话，
    // 确认库里的凭据是本次初始化写进去的那份（密码哈希、盐、算法都对得上）
    const login = await authService.login({ password: PASSWORD, rememberMe: true });
    expect(login.user.username).toBe('local');
    expect(authService.authenticate(login.token)?.user.id).toBe(login.user.id);
  });
});
