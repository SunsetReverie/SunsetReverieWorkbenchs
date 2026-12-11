import { describe, expect, it } from 'vitest';
import { evaluatePasswordStrength } from '../src';

/** 密码强度分档的纯函数测试。 */
describe('evaluatePasswordStrength · 密码强度', () => {
  it('空密码给出 0 分与输入提示', () => {
    expect(evaluatePasswordStrength('')).toEqual({
      score: 0,
      label: '很弱',
      hints: ['请输入密码'],
    });
  });

  it('短密码给低分并提示长度', () => {
    const result = evaluatePasswordStrength('abc');
    expect(result.score).toBeLessThanOrEqual(1);
    expect(result.hints).toContain('至少 8 个字符');
  });

  it('长且字符种类丰富的密码给满分', () => {
    const result = evaluatePasswordStrength('Str0ng-Passphrase-2026!');
    expect(result.score).toBe(4);
    expect(result.label).toBe('很强');
    expect(result.hints).toEqual([]);
  });

  it('纯数字即使很长也不给满分', () => {
    const result = evaluatePasswordStrength('12345678901234567890');
    expect(result.score).toBeLessThan(4);
    expect(result.hints).toContain('混合使用大小写字母、数字和符号');
  });

  it('分数始终落在 0~4 之间', () => {
    for (const value of ['a', 'abcdefgh', 'Abcdefg1', 'Abcdefg1!', 'Abcdefghijkl1!']) {
      expect(evaluatePasswordStrength(value).score).toBeGreaterThanOrEqual(0);
      expect(evaluatePasswordStrength(value).score).toBeLessThanOrEqual(4);
    }
  });
});
