import { randomInt } from 'node:crypto';
import { RECOVERY_CODE_GROUP, RECOVERY_CODE_LENGTH } from '@workbench/shared';

/**
 * 恢复码的生成与规范化。
 *
 * 字符表刻意去掉了 0 / O / 1 / I / L 等易混字符：恢复码是要**手抄**下来的
 * （打印、写在纸上），认错一个字符就等于密码永远找不回来。
 * 剩余 31 个字符每位约 4.95 bit，20 位 ≈ 99 bit —— 暴力猜中的概率可以忽略。
 *
 * 取字符用 `randomInt`（拒绝采样，均匀分布）而不是对随机字节取模：
 * 31 不是 2 的幂，取模会让靠前的字符出现得更频繁。
 */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/**
 * 生成一枚恢复码（未分组的 20 位原始形式）。
 *
 * @returns 恢复码原始字符串
 */
export function generateRecoveryCode(): string {
  let code = '';
  for (let index = 0; index < RECOVERY_CODE_LENGTH; index += 1) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return code;
}

/**
 * 按 5 位一组插入连字符，供界面展示。
 *
 * @param code 原始恢复码（或已被规范化的恢复码）
 * @returns 形如 `2K7MP-9XQ4T-…` 的分组形式
 */
export function formatRecoveryCode(code: string): string {
  const groups: string[] = [];
  for (let index = 0; index < code.length; index += RECOVERY_CODE_GROUP) {
    groups.push(code.slice(index, index + RECOVERY_CODE_GROUP));
  }
  return groups.join('-');
}

/**
 * 规范化用户输入的恢复码。
 *
 * 手抄回来的输入必然带着连字符、空格，字母大小写也不能保证 ——
 * 校验前统一成「大写、无分隔」的原始形式。
 * 注意**不能**顺手纠正易混字符（如把 O 当成 0）：那会把错误输入变成一次
 * 有效尝试，反而降低熵；让用户重新核对更安全。
 *
 * @param input 用户输入
 * @returns 规范化后的恢复码
 */
export function normalizeRecoveryCode(input: string): string {
  return input.replace(/[\s-]/g, '').toUpperCase();
}
