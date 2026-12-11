import { describe, expect, it } from 'vitest';
import { formatNoteDate, insertTextAtSelection } from '../src';

describe('insertTextAtSelection', () => {
  it('空选区时在光标处插入', () => {
    expect(insertTextAtSelection('abc', 1, 1, '😀')).toEqual({
      text: 'a😀bc',
      from: 3,
      to: 3,
    });
  });

  it('有选区时替换选中内容', () => {
    expect(insertTextAtSelection('hello world', 6, 11, '笔记')).toEqual({
      text: 'hello 笔记',
      from: 8,
      to: 8,
    });
  });

  it('空插入不改变文档与选区', () => {
    expect(insertTextAtSelection('abc', 1, 2, '')).toEqual({ text: 'abc', from: 1, to: 2 });
  });

  it('越界位置被夹到文档范围内', () => {
    expect(insertTextAtSelection('abc', 99, 100, '!')).toEqual({ text: 'abc!', from: 4, to: 4 });
    expect(insertTextAtSelection('abc', -5, 1, '!')).toEqual({ text: '!bc', from: 1, to: 1 });
  });

  it('emoji 光标落在完整代理对之后', () => {
    const result = insertTextAtSelection('前后', 1, 1, '🎉');

    expect(result.text).toBe('前🎉后');
    expect(result.from).toBe(3);
    expect(result.text.slice(0, result.from)).toBe('前🎉');
  });
});

describe('formatNoteDate', () => {
  it('按本地日输出 YYYY-MM-DD', () => {
    expect(formatNoteDate(new Date(2026, 11, 10, 23, 30))).toBe('2026-12-10');
  });
});
