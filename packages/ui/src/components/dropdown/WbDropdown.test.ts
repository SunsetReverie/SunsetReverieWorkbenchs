import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WbDropdown from './WbDropdown.vue';

/**
 * WbDropdown 的浮层通过 Teleport 渲染在 body 下，
 * 因此断言要用 `document.body`，并且**用例结束后必须卸载组件** ——
 * 否则上一个用例留在 body 里的浮层会让下一个用例直接命中残留节点，
 * 表现为「单跑能过、连跑必挂」。
 */
enableAutoUnmount(afterEach);

/** 菜单项 */
const ITEMS = [
  { key: 'edit', label: '编辑' },
  { key: 'delete', label: '删除', danger: true },
  { key: 'disabled', label: '禁用项', disabled: true },
];

/**
 * 在触发按钮上派发一次**会冒泡**的点击。
 *
 * ⚠️ 不能用 `wrapper.find('button').trigger('click')`。
 *
 * 双重 toggle 的成因正是「按钮上的点击**冒泡到包裹层**，两个 handler
 * 各切换一次」。而 `trigger()` 派发的事件在测试环境里到不了包裹层 ——
 * 于是只切换一次、菜单正常打开，**bug 存在时测试照样通过**
 * （我第一版就是这么写的，把 bug 加回去复跑仍然全绿）。
 *
 * 这里手工派发 `bubbles: true` 的事件，与真实浏览器一致。
 *
 * ⚠️ jsdom 的怪癖：这个派发**偶尔**完全到不了包裹层的 listener
 * （dispatchEvent 返回后 isOpen 没变，微任务里也没执行；连跑时随机出现，
 * 旧版测试同样如此，与组件实现无关，真实浏览器从未复现）。
 * 因此派发后验证 isOpen 是否达到期望方向，没生效就重派一次。
 * 重试**不会**掩盖双重 toggle 的回归 —— 那个 bug 是「一次点击切换两次、
 * 净效果为零」，重派之后依然是两次抵消，waitForMenuOpen 照样超时。
 *
 * @param wrapper 组件实例
 * @param expectOpen 本次点击后期望的状态（true 打开 / false 关闭）
 */
async function clickTrigger(wrapper: ReturnType<typeof mount>, expectOpen: boolean): Promise<void> {
  const btn = wrapper.find('button');
  const isOpen = () =>
    (wrapper.findComponent({ name: 'WbPopover' }).vm as unknown as { isOpen: boolean }).isOpen;

  btn.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await flushDom();
  if (isOpen() === expectOpen) return;

  btn.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await flushDom();
}

/**
 * 等菜单出现。
 *
 * ⚠️ 一律**不要**用「等固定时长 + 断言」的写法（不管是 `Promise.resolve()`
 * 还是几个 `nextTick`）：浮层要经过 Teleport、过渡与样式注入，
 * 需要多少个任务是不确定的。单独跑本文件时通常刚好够，
 * 与其他测试文件同跑就会随机不够 ——
 * 症状是「菜单明明该开着，却找不到」，报错完全指不到原因
 * （我为这条 flake 反复怀疑过自己的改动、来回试了好几轮）。
 *
 * 轮询到**可观察结果**出现为止，就与「需要多少个任务」无关了。
 */
async function waitForMenuOpen(): Promise<void> {
  await vi.waitFor(() => expect(findMenu()).not.toBeNull());
}

/**
 * 等菜单消失。
 *
 * 离场过渡期间元素还留在 DOM 里，所以这一侧同样要轮询 ——
 * 「点了关闭之后菜单立刻不在」是不成立的前提。
 */
async function waitForMenuClosed(): Promise<void> {
  await vi.waitFor(() => expect(findMenu()).toBeNull());
}

/** 等菜单渲染出全部条目 */
async function waitForMenuItems(): Promise<void> {
  await vi.waitFor(() => {
    const labels = Array.from(document.body.querySelectorAll('.wb-menu__label')).map(
      (node) => node.textContent,
    );
    expect(labels).toEqual(['编辑', '删除', '禁用项']);
  });
}

/**
 * 等待浮层渲染完成。
 *
 * ⚠️ 不要用 `await Promise.resolve()`：它只推进**一个**微任务，而
 * Teleport 里的浮层要经过「组件更新 → 过渡钩子 → 样式注入」好几步。
 *
 * 这类断言在**单独运行这个文件时通常能过**，但与其他测试文件同跑时会挂 ——
 * 因为执行顺序变了，进入本文件时已经排队的微任务数量也变了。
 * 症状是「单跑全绿、全量随机红一两条」，而报错只说「菜单项是空的」，
 * 完全指不到真正的原因（我为此怀疑过自己的改动，来回试了好几轮）。
 *
 * 等一个宏任务（`setTimeout 0`）能把此前排队的微任务与渲染回调全部放完，
 * 与「排了多少个微任务」无关，因此稳定。
 */
async function flushDom(): Promise<void> {
  await nextTick();
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * 查找已挂载到 body 的菜单面板。
 *
 * @returns 面板元素；未打开时为 null
 */
function findMenu(): Element | null {
  return document.body.querySelector('.wb-menu');
}

/**
 * 在 body 里点击一个菜单项。
 *
 * 菜单项渲染在 Teleport 里，不在 wrapper 内，因此要走 DOM 而不是 wrapper.find。
 *
 * @param index 第几个菜单项
 */
function clickItem(index: number): void {
  const items = document.body.querySelectorAll('.wb-menu__item');
  const target = items[index];

  target?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

/**
 * 挂载并打开菜单，返回组件实例。
 *
 * 统一入口：所有用例都从这里开菜单，顺带锁住「默认触发按钮能打开菜单」这条主线。
 *
 * @returns 已打开菜单的组件实例
 */
async function mountOpened(): Promise<ReturnType<typeof mount>> {
  const wrapper = mount(WbDropdown, { props: { items: ITEMS, label: '更多操作' } });

  await waitForMenuClosed();

  await clickTrigger(wrapper, true);
  await waitForMenuOpen();
  return wrapper;
}

describe('WbDropdown', () => {
  it('★ 点击默认触发按钮能打开菜单', async () => {
    /*
     * 这条用例锁住的是一个**存在了很久**的 bug：
     *
     * 默认触发按钮上写着 `@click="toggle"`，而 `WbPopover` 的触发包裹层
     * 也绑了 `@click`（`onTriggerClick`，同样 toggle）。按钮的点击会
     * 冒泡到包裹层，于是一次点击切换了**两次** —— 净效果为零，
     * 菜单永远打不开。
     *
     * 难发现的原因：从外层 div 派发点击是能打开的（只切换一次），
     * 而用户的鼠标只会落在按钮上。DevUiView 的两个示例与待办的行操作菜单
     * 全部用默认触发按钮，也就是全都点不开。
     */
    const wrapper = mount(WbDropdown, { props: { items: ITEMS, label: '更多操作' } });

    await waitForMenuClosed();

    await clickTrigger(wrapper, true);
    await waitForMenuOpen();

    // 用例结束时把菜单关掉，别把「打开态」带进下一个用例
    await clickTrigger(wrapper, false);
    await waitForMenuClosed();
  });

  it('再点一次关闭', async () => {
    const wrapper = await mountOpened();

    await clickTrigger(wrapper, false);
    await waitForMenuClosed();
  });

  it('菜单项全部渲染出来', async () => {
    await mountOpened();
    await waitForMenuItems();
  });

  it('点击菜单项抛出 select 并关掉面板', async () => {
    const wrapper = await mountOpened();

    clickItem(0);
    await flushDom();

    expect(wrapper.emitted('select')?.[0]).toEqual(['edit']);
    // 先关面板再抛事件：反过来会让「点击后弹确认框」出现面板悬在上面的残留
    await waitForMenuClosed();
  });

  it('禁用项不抛事件', async () => {
    const wrapper = await mountOpened();

    clickItem(2);
    await flushDom();

    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('键盘也能打开（Enter）', async () => {
    const wrapper = mount(WbDropdown, { props: { items: ITEMS, label: '更多操作' } });

    await waitForMenuClosed();

    await wrapper.find('.wb-popover__trigger').trigger('keydown', { key: 'Enter' });
    await waitForMenuOpen();
  });
});
