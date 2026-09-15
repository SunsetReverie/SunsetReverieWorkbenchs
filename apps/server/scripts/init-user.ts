import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEnv } from '../src/config/env';
import { closeDatabase, openDatabase } from '../src/db/client';
import { migrate } from '../src/db/migrate';
import { hashPassword } from '../src/lib/password';
import { promptHidden, promptLine, validatePassword } from '../src/lib/prompt';
import * as userRepo from '../src/repositories/user.repo';

/**
 * 创建本地单用户（`pnpm init-user`）。
 *
 * 密码通过**隐藏回显**的交互式输入获取，不经过命令行参数 ——
 * 后者会进入 shell history。若确实需要自动化，可用管道输入（见 prompt.ts 的说明）。
 *
 * 已存在用户时会拒绝执行并提示改用 `pnpm reset-password`，
 * 避免误操作把现有账户和它的数据关系搞乱。
 */

const here = dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  const env = getEnv();
  const db = openDatabase(env.DATA_DIR);
  migrate(db, join(here, '../migrations'));

  console.log('\n个人工作台 · 创建本地账户');
  console.log('─'.repeat(40));

  if (userRepo.countUsers() > 0) {
    console.error('已存在本地账户，不再重复创建。');
    console.error('如需重置密码，请执行：pnpm reset-password\n');
    closeDatabase();
    process.exitCode = 1;
    return;
  }

  const displayName = (await promptLine('显示名称（回车默认「本地用户」）：')) || '本地用户';

  const password = await promptHidden('设置密码（至少 8 位，需含字母与数字）：');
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
  const user = userRepo.create({
    username: 'local',
    passwordHash: hashed.hash,
    passwordSalt: hashed.salt,
    passwordAlgo: hashed.algo,
    passwordParams: JSON.stringify(hashed.params),
    displayName,
    // 头像占位文字取显示名首字（设计稿为单字母）
    avatarText: displayName.slice(0, 1).toUpperCase(),
  });

  console.log('\n账户创建成功');
  console.log(`  ID        ${user.id}`);
  console.log(`  显示名称  ${user.displayName}`);
  console.log(`  数据目录  ${env.DATA_DIR}`);
  console.log('\n现在可以启动服务：pnpm dev\n');

  closeDatabase();
}

main().catch((error: unknown) => {
  console.error('\n创建账户失败：', error instanceof Error ? error.message : error);
  closeDatabase();
  process.exitCode = 1;
});
