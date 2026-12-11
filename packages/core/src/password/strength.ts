/**
 * 密码强度评估。
 *
 * 只给提示，不做强制拦截：密码管理器里既有 40 位随机串，
 * 也有路由器后台那种 6 位数字 PIN，强行要求复杂度只会让用户没法记录真实密码。
 * 这里输出的分档用于表单里的即时反馈，帮助用户「顺手换个更稳的」。
 */

/** 密码强度结果 */
export interface PasswordStrength {
  /** 0~4，数字越大越强 */
  score: 0 | 1 | 2 | 3 | 4;
  /** 中文档位文案 */
  label: string;
  /** 可改进项；已经很强时为空数组 */
  hints: string[];
}

const LABELS = ['很弱', '较弱', '一般', '较强', '很强'] as const;

/**
 * 评估密码强度。
 *
 * 规则：长度 8 / 12 各计一分；字符种类达到 3 类计一分；
 * 长度达到 16 且字符种类达到 3 类再计一分。总分封顶 4。
 *
 * @param password 待评估的密码
 * @returns 强度分档与改进建议
 */
export function evaluatePasswordStrength(password: string): PasswordStrength {
  const value = password ?? '';
  const hints: string[] = [];
  let score = 0;

  if (value.length >= 8) score += 1;
  else hints.push('至少 8 个字符');

  if (value.length >= 12) score += 1;
  else if (value.length >= 8) hints.push('达到 12 位会更安全');

  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) =>
    pattern.test(value),
  ).length;
  if (kinds >= 3) score += 1;
  else hints.push('混合使用大小写字母、数字和符号');

  if (value.length >= 16 && kinds >= 3) score += 1;
  else if (score < 4) hints.push('长度达到 16 位更强');

  if (!value) {
    score = 0;
    hints.length = 0;
    hints.push('请输入密码');
  }

  const safeScore = Math.min(4, score) as PasswordStrength['score'];
  return { score: safeScore, label: LABELS[safeScore] ?? '很弱', hints };
}
