import { describe, expect, it } from 'vitest';
import { formatContentRange, formatUnsatisfiedRange, parseByteRange } from '../src';

describe('parseByteRange · Range 头解析', () => {
  it('没有 Range 头时返回完整内容', () => {
    expect(parseByteRange(undefined, 1000)).toEqual({ kind: 'full' });
    expect(parseByteRange(null, 1000)).toEqual({ kind: 'full' });
    expect(parseByteRange('', 1000)).toEqual({ kind: 'full' });
  });

  it('★ 合法的闭区间', () => {
    expect(parseByteRange('bytes=0-99', 1000)).toEqual({ kind: 'partial', start: 0, end: 99 });
    expect(parseByteRange('bytes=100-199', 1000)).toEqual({
      kind: 'partial',
      start: 100,
      end: 199,
    });
    // 最后一个字节
    expect(parseByteRange('bytes=999-999', 1000)).toEqual({
      kind: 'partial',
      start: 999,
      end: 999,
    });
  });

  it('★ 开区间（到结尾）', () => {
    expect(parseByteRange('bytes=900-', 1000)).toEqual({ kind: 'partial', start: 900, end: 999 });
    expect(parseByteRange('bytes=0-', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 });
  });

  it('★ 后缀形式（最后 N 字节）', () => {
    expect(parseByteRange('bytes=-100', 1000)).toEqual({ kind: 'partial', start: 900, end: 999 });
    // 只请求 1 个字节
    expect(parseByteRange('bytes=-1', 1000)).toEqual({ kind: 'partial', start: 999, end: 999 });
  });

  it('★ 后缀大于总长时返回整个资源（RFC 规定）', () => {
    expect(parseByteRange('bytes=-5000', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 });
  });

  it('★ 终点越界时夹紧而不是拒绝', () => {
    expect(parseByteRange('bytes=0-99999', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 });
    expect(parseByteRange('bytes=500-99999', 1000)).toEqual({
      kind: 'partial',
      start: 500,
      end: 999,
    });
  });

  it('★ 起点越界返回 416', () => {
    expect(parseByteRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseByteRange('bytes=2000-3000', 1000)).toEqual({ kind: 'unsatisfiable' });
  });

  it('★ 终点早于起点返回 416', () => {
    expect(parseByteRange('bytes=500-100', 1000)).toEqual({ kind: 'unsatisfiable' });
  });

  it('★ 后缀为 0 返回 416（要 0 个字节没有意义）', () => {
    expect(parseByteRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' });
  });

  it('★ 空资源任何区间都无法满足', () => {
    expect(parseByteRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseByteRange('bytes=-10', 0)).toEqual({ kind: 'unsatisfiable' });
  });

  it('★ 语法非法时忽略 Range 回完整内容（不是 416）', () => {
    // 416 只用于「语法正确但要不到」；语法错误应当当成没有 Range
    for (const header of [
      'bytes=',
      'bytes=-',
      'bytes=abc-def',
      'bytes=1-2-3',
      'items=0-10',
      'bytes= 0-10 extra',
    ]) {
      expect(parseByteRange(header, 1000)).toEqual({ kind: 'full' });
    }
  });

  it('★ 多区间降级为完整内容（不实现 multipart/byteranges）', () => {
    expect(parseByteRange('bytes=0-99,200-299', 1000)).toEqual({ kind: 'full' });
  });

  it('大小写与空白不影响识别', () => {
    expect(parseByteRange('  BYTES=0-99  ', 1000)).toEqual({ kind: 'partial', start: 0, end: 99 });
  });

  it('超大数值不会溢出成 NaN', () => {
    const result = parseByteRange('bytes=0-99999999999999999999', 1000);
    expect(result).toEqual({ kind: 'partial', start: 0, end: 999 });
  });

  it('构造响应头', () => {
    expect(formatContentRange(0, 99, 1000)).toBe('bytes 0-99/1000');
    expect(formatUnsatisfiedRange(1000)).toBe('bytes */1000');
  });
});
