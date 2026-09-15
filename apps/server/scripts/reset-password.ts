import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env';
import { closeDatabase, openDatabase } from '../src/db/client';
import { migrate } from '../src/db/migrate';
import { hashPassword } from '../src/lib/password';
import { promptConfirm, promptHidden, validatePassword } from '../src/lib/prompt';
import * as sessionRepo from '../src/repositories/session.repo';
import * as userRepo from '../src/repositories/user.repo';

/**
 * 重置本地账户密码（`pnpm reset-password`）。
 *
 * 这是「忘记密码」的**唯一**途径 —— 单用户模式且未绑定邮箱，
 * 不存在通过邮件找回的路径。登录页的「忘记密码」文案因此指向本脚本，
 * 而不是一个死链接（见 PLAN.md M10 的说明）。
 *
 * 重置后会**销毁全部会话**，强制所有已登录设备重新登录。
 */

const here = dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const env = getEnv();
  const db = openDatabase(env.DATA_DIR);
  migrate(db, join(here, '../migrations'));

  console.log('\n个人工作台 · 重置密码');
  console.log('─'.repeat(40));

  const user = userRepo.findByUsername('local');
  if (!user) {
    console.error('尚未创建本地账户，请先执行：pnpm init-user\n');
    closeDatabase();
    process.exitCode = 1;
    return;
  }

  const confirmed = await promptConfirm(
    `将为账户「${user.displayName ?? user.username}」重置密码，继续？`,
  );
  if (!confirmed) {
    console.log('已取消。\n');
    closeDatabase();
    return;
  }

  const password = await promptHidden('新密码（至少 8 位，需含字母与数字）：');
  const problem = validatePassword(password);
  if (problem) {
    console.error(`\n密码不符合要求：${problem}\n`);
    closeDatabase();
    process.exitCode = 1;
    return;
  }

  const again = await promptHidden('再次输入确认：');
  if (again !== password) {
    console.error('\n两次输入不一致，已取消。\n');
    closeDatabase();
    process.exitCode = 1;
    return;
  }

  const hashed = await hashPassword(password);
  userRepo.updatePassword(user.id, hashed);

  // 强制所有设备重新登录：密码都换了，旧会话不应继续有效
  sessionRepo.deleteByUserId(user.id);

  console.log('\n密码已重置，且已销毁全部登录会话。');
  console.log('请重新登录：pnpm dev\n');

  closeDatabase();
}

main().catch((error: unknown) => {
  console.error('\n重置密码失败：', error instanceof Error ? error.message : error);
  closeDatabase();
  process.exitCode = 1;
});
