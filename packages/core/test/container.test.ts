import { describe, expect, it } from 'vitest';
import { containerDeleteText } from '../src';

/**
 * 删除容器的确认文案。
 *
 * 这一句文案是有实际后果的：外键是 `onDelete: 'set null'`，
 * 删分类/文件夹**不会**删掉里面的东西，但用户几乎都会以为会删。
 * 说错了要么让人不敢用这个按钮，要么让人以为分类归属会保留。
 */

/** 收藏分类的上下文 */
const bookmark = { container: '分类', noun: '收藏', orphanLabel: '未分类' };

/** 文件文件夹的上下文 */
const folder = { container: '文件夹', noun: '文件', orphanLabel: '未归档' };

describe('containerDeleteText', () => {
  it('非空时说明内容会移入哪里', () => {
    const result = containerDeleteText({ ...bookmark, count: 3 });

    expect(result.hasContent).toBe(true);
    expect(result.message).toContain('3 个收藏');
    expect(result.message).toContain('未分类');
  });

  it('★ 非空时明确说出「不会被删除」', () => {
    // 这是最关键的一句：光说「移入未分类」还不够，
    // 用户需要看到「不会被删除」才能放心点下去
    const result = containerDeleteText({ ...bookmark, count: 5 });

    expect(result.message).toContain('不会被删除');
  });

  it('★ 只说「移入」，不说「删除收藏」这种会让人误解的措辞', () => {
    const result = containerDeleteText({ ...bookmark, count: 2 });

    // 「删除」二字只能出现在「不会被删除」里
    expect(result.message.match(/删除/g)?.length).toBe(1);
  });

  it('空容器不说数量，也不带警告口吻', () => {
    const result = containerDeleteText({ ...bookmark, count: 0 });

    expect(result.hasContent).toBe(false);
    expect(result.message).toContain('空');
    // 不该出现「0 个收藏」这种像模板漏填的句子
    expect(result.message).not.toContain('0 个');
  });

  it('单个条目也用同一句式（中文没有单复数变化）', () => {
    const result = containerDeleteText({ ...bookmark, count: 1 });

    expect(result.message).toContain('1 个收藏');
  });

  it('★ 负数按 0 处理（不显示「-1 个收藏」）', () => {
    const result = containerDeleteText({ ...bookmark, count: -3 });

    expect(result.hasContent).toBe(false);
    expect(result.message).not.toContain('-');
  });

  it('小数向下取整（计数不该出现小数点）', () => {
    const result = containerDeleteText({ ...bookmark, count: 2.7 });

    expect(result.message).toContain('2 个收藏');
  });

  it('文件文件夹走同一套句式，换的是名词', () => {
    const result = containerDeleteText({ ...folder, count: 4 });

    expect(result.message).toContain('4 个文件');
    expect(result.message).toContain('未归档');
    expect(result.message).toContain('不会被删除');
  });

  it('空文件夹说的是「文件夹是空的」而不是「分类是空的」', () => {
    const result = containerDeleteText({ ...folder, count: 0 });

    expect(result.message).toContain('文件夹');
    expect(result.message).not.toContain('分类');
  });
});
