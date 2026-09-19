import { describe, expect, it } from 'vitest';
import { HTTP_STATUSES, httpStatusCategoryOf, searchHttpStatus } from '../src';

describe('★ HTTP 状态码速查', () => {
  it('表按码值升序且不重复（下拉里出现重复码是最难解释的 bug）', () => {
    const codes = HTTP_STATUSES.map((entry) => entry.code);

    expect(codes.length).toBeGreaterThan(50);
    expect(codes).toEqual([...codes].sort((a, b) => a - b));
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('每条都有名称与排查说明', () => {
    for (const entry of HTTP_STATUSES) {
      expect(entry.name, `${entry.code} 缺名称`).toBeTruthy();
      // 说明不能只是名称的复述，否则这个工具就没意义了
      expect(entry.summary.length, `${entry.code} 的说明太短`).toBeGreaterThan(8);
    }
  });

  it('分类按百位推导，越界返回 null', () => {
    expect(httpStatusCategoryOf(100)).toBe('info');
    expect(httpStatusCategoryOf(204)).toBe('success');
    expect(httpStatusCategoryOf(308)).toBe('redirect');
    expect(httpStatusCategoryOf(418)).toBe('client');
    expect(httpStatusCategoryOf(503)).toBe('server');

    // 不把越界值硬塞进某个桶里
    expect(httpStatusCategoryOf(99)).toBeNull();
    expect(httpStatusCategoryOf(600)).toBeNull();
  });

  it('空关键词返回全部', () => {
    expect(searchHttpStatus('')).toHaveLength(HTTP_STATUSES.length);
    expect(searchHttpStatus('   ')).toHaveLength(HTTP_STATUSES.length);
  });

  it('按码值前缀命中', () => {
    const hits = searchHttpStatus('404');
    expect(hits.map((entry) => entry.code)).toContain(404);
  });

  it('按英文名称命中且大小写不敏感', () => {
    expect(searchHttpStatus('bad gateway').map((entry) => entry.code)).toContain(502);
    expect(searchHttpStatus('BAD GATEWAY').map((entry) => entry.code)).toContain(502);
  });

  it('按中文说明命中（排查时想不起码值，只记得现象）', () => {
    // 「限流」只出现在 429 的说明里，用它验证说明确实参与了检索
    expect(searchHttpStatus('限流').map((entry) => entry.code)).toEqual([429]);
  });

  it('无命中返回空数组而不是全部', () => {
    expect(searchHttpStatus('不存在的关键词zzz')).toEqual([]);
  });
});
