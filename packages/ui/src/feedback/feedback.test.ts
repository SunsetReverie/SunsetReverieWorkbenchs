import { beforeEach, describe, expect, it } from 'vitest';
import { clearToasts, dismissToast, enqueueToast, toast } from './toast';
import { clearMessages, message } from './message';
import { confirmDialog } from './confirm';
import { activeConfirm } from './queue';

/**
 * 命令式反馈四件套的行为测试。
 *
 * 这些 API 是模块级的（队列挂在模块作用域上），因此**用例之间共享状态** ——
 * 每个用例前必须清空，否则断言会互相污染。这也正是真实应用里
 * 「忘记 clear」会出现的 bug 形态：第二条提示消失得莫名其妙。
 */

beforeEach(() => {
  clearToasts();
  clearMessages();
  // 确认框是单例状态，若前一个用例留下了未决项，先以 false 结束
  activeConfirm.value?.resolve(false);
  activeConfirm.value = null;
});

describe('toast', () => {
  it('入队后可通过 id 关闭', () => {
    const id = toast.info('第一条');
    expect(toastLength()).toBe(1);

    dismissToast(id);
    expect(toastLength()).toBe(0);
  });

  it('同屏超过上限时丢弃最早的', () => {
    // MAX_VISIBLE_TOASTS = 5，推 7 条
    for (let index = 0; index < 7; index += 1) {
      toast.info(`第 ${index} 条`);
    }

    expect(toastLength()).toBe(5);
    // 被丢弃的应该是最早的两条
    const texts = currentTexts();
    expect(texts[0]).toBe('第 2 条');
    expect(texts.at(-1)).toBe('第 6 条');
  });

  it('loading 默认常驻（duration 为 0）', () => {
    const id = toast.loading('处理中…');
    const item = peekToast(id);
    expect(item?.duration).toBe(0);
  });
});

describe('message.keyed（同键原地更新）', () => {
  it('同一 key 更新内容而不是堆叠', () => {
    message.keyed('save-todo', { message: '保存中…', type: 'loading' });
    message.keyed('save-todo', { message: '保存失败', type: 'error' });
    message.keyed('save-todo', { message: '保存失败', type: 'error' });

    expect(toastLength()).toBe(1);
    expect(currentTexts()[0]).toBe('保存失败');
  });

  it('不同 key 各自成条', () => {
    message.keyed('a', { message: 'A' });
    message.keyed('b', { message: 'B' });

    expect(toastLength()).toBe(2);
  });

  it('按 key 关闭后，同 key 再次调用会新建而不是更新幽灵项', () => {
    const id = message.keyed('retry', { message: '第一次' });
    message.dismiss('retry');
    expect(toastLength()).toBe(0);

    const nextId = message.keyed('retry', { message: '第二次' });
    expect(toastLength()).toBe(1);
    expect(nextId).not.toBe(id);
    expect(currentTexts()[0]).toBe('第二次');
  });

  it('同 key 被数量上限挤掉后也能正常新建', () => {
    // 用 keyed 占住一个位置，然后用普通 toast 把队列挤爆
    message.keyed('victim', { message: '受害者' });
    for (let index = 0; index < 5; index += 1)
      enqueueToast({ message: `挤占 ${index}`, type: 'info', duration: 1 });

    expect(toastLength()).toBe(5);
    // 此时 'victim' 已不在队列里；再 keyed 同键应正常入队
    message.keyed('victim', { message: '回来了' });
    expect(toastLength()).toBe(5);
    expect(currentTexts().at(-1)).toBe('回来了');
  });
});

describe('confirmDialog', () => {
  it('确认时 resolve(true)', async () => {
    const pending = confirmDialog({ title: '删除？', danger: true });

    expect(activeConfirm.value?.title).toBe('删除？');
    activeConfirm.value?.resolve(true);

    await expect(pending).resolves.toBe(true);
  });

  it('取消时 resolve(false)', async () => {
    const pending = confirmDialog('继续吗？');
    activeConfirm.value?.resolve(false);

    await expect(pending).resolves.toBe(false);
  });

  it('弹出新的确认框会以 false 结束旧的（避免 await 永久挂起）', async () => {
    const first = confirmDialog({ title: '第一个' });
    const second = confirmDialog({ title: '第二个' });

    // 旧的那个立即被结束
    await expect(first).resolves.toBe(false);
    // 新的仍在等待用户
    expect(activeConfirm.value?.title).toBe('第二个');
    activeConfirm.value?.resolve(true);

    await expect(second).resolves.toBe(true);
  });

  it('字符串入参等价于只传 title', () => {
    void confirmDialog('简单确认');
    expect(activeConfirm.value?.title).toBe('简单确认');
    expect(activeConfirm.value?.danger).toBe(false);
    activeConfirm.value?.resolve(false);
  });
});

/* ---- 辅助：访问队列内容（不直接 import reactive 数组，保持断言集中） ---- */

import { toasts } from './queue';

/** 当前队列长度 */
function toastLength(): number {
  return toasts.length;
}

/** 当前队列中的文案列表 */
function currentTexts(): string[] {
  return toasts.map((item) => item.message);
}

/** 按 id 查找队列项 */
function peekToast(id: number): { duration: number; message: string } | undefined {
  return toasts.find((item) => item.id === id);
}
