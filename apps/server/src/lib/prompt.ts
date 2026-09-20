import { createInterface } from 'node:readline';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@workbench/shared';

/**
 * 终端交互工具（仅供 scripts/ 下的运维脚本使用）。
 *
 * 之所以自己写而不是引 prompt 库：
 * - 需求极小（读一行、隐藏输入、确认）；
 * - 密码相关逻辑不该多一个第三方依赖。
 */

/**
 * 非交互模式下从 stdin 依次取行。
 *
 * 整个 stdin 只读一次并缓存成队列 —— 如果每次提示都去读一遍，
 * 第一次调用就会把管道里剩余的内容全部消费掉，后续提示永远拿到空值。
 * （这是管道化调用最容易踩的坑：交互式测试完全正常，一放进脚本就静默失败。）
 */
let stdinQueue: string[] | null = null;

/**
 * 取下一条 stdin 行（仅在非 TTY 下使用）。
 *
 * @returns 该行内容（已 trim）；耗尽后返回空串
 */
async function nextStdinLine(): Promise<string> {
  if (!stdinQueue) {
    const chunks: string[] = [];
    for await (const chunk of process.stdin) chunks.push(String(chunk));
    stdinQueue = chunks.join('').split('\n');
    // 末尾换行会产生一个多余的空串，去掉它，否则会多出一个「空行输入」
    if (stdinQueue.length > 0 && stdinQueue[stdinQueue.length - 1] === '') {
      stdinQueue.pop();
    }
  }
  return (stdinQueue.shift() ?? '').trim();
}

/**
 * 读取一行输入（可见）。
 *
 * 当 stdin 不是 TTY（被管道或 CI 调用）时按顺序从队列取行，
 * 这样脚本可以被自动化调用而不会挂死等输入。
 *
 * @param label 提示文案（非 TTY 下不回显）
 * @returns 用户输入的字符串（已 trim）
 */
export async function promptLine(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return nextStdinLine();
  }

  return new Promise<string>((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(label, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * 读取一行输入（隐藏回显）。
 *
 * 实现方式：接管 readline 的输出，只放行换行 ——
 * 这样密码既不会显示在终端上，也不会进入 scrollback 缓冲。
 *
 * ⚠️ 非 TTY 环境下无法隐藏，会退化为普通读取（此时应当用管道并自行承担风险）。
 *
 * @param label 提示文案
 * @returns 用户输入的字符串（不 trim，密码可能含空格）
 */
export async function promptHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return nextStdinLine();
  }

  return new Promise<string>((resolve) => {
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    // 屏蔽回显：只允许换行透出，其余字符一律吞掉
    const original = rl as unknown as { _writeToOutput: (chunk: string) => void };
    original._writeToOutput = (chunk: string): void => {
      if (chunk.includes('\n') || chunk.includes('\r')) {
        process.stdout.write('\n');
      }
    };

    process.stdout.write(label);
    rl.question('', (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

/**
 * 二次确认。
 *
 * @param label 提示文案（会自动追加 `[y/N] `）
 * @returns 用户是否确认
 */
export async function promptConfirm(label: string): Promise<boolean> {
  const answer = await promptLine(`${label} [y/N] `);
  return /^y(es)?$/i.test(answer);
}

/**
 * 校验密码复杂度。
 *
 * 规则**必须**与 `PasswordRule`（contracts/auth.ts）、初始化页三处一致：
 * 分叉会出现「页面上能设的密码，CLI 偏偏拒绝」这种自相矛盾。
 * 这里按 CLI 的逐条提示口吻返回原因，但阈值取自同一份常量。
 *
 * @param password 待校验的密码
 * @returns 通过时返回 null，否则返回错误说明
 */
export function validatePassword(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `密码至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (password.length > PASSWORD_MAX_LENGTH) return '密码过长';
  if (!/[a-zA-Z]/.test(password)) return '密码需包含字母';
  if (!/\d/.test(password)) return '密码需包含数字';
  return null;
}
