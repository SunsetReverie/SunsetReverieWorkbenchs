import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WbContextMenu from './WbContextMenu.vue';

/**
 * WbContextMenu 的面板通过 Teleport 渲染在 body 下，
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

type MenuInstance = {
  open: (x: number, y: number) => Promise<void>;
};

/**
 * 打开菜单。
 *
 * 组件是纯命令式的（没有触发插槽），测试直接调 expose 的 open ——
 * 与真实调用方（TodosView 的右键委托）一致。
 *
 * @param wrapper 组件实例
 * @param x 视口 x
 * @param y 视口 y
 */
async function openMenu(wrapper: ReturnType<typeof mount>, x = 100, y = 100): Promise<void> {
  void (wrapper.vm as unknown as MenuInstance).open(x, y);
  await waitForOpen();
}

/** 等面板出现（轮询到可观察结果，理由见 WbDropdown.test.ts） */
async function waitForOpen(): Promise<void> {
  await vi.waitFor(() => expect(findPanel()).not.toBeNull());
}

/** 等面板消失 */
async function waitForClosed(): Promise<void> {
  await vi.waitFor(() => expect(findPanel()).toBeNull());
}

/** 等渲染稳定（Teleport + 样式注入需要多个任务，理由见 WbDropdown.test.ts） */
async function flushDom(): Promise<void> {
  await nextTick();
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** 查找已挂载到 body 的面板；未打开时为 null */
function findPanel(): Element | null {
  return document.body.querySelector('.wb-context-menu');
}

/** body 里的全部菜单项 */
function menuItems(): NodeListOf<HTMLButtonElement> {
  return document.body.querySelectorAll('.wb-menu__item');
}

describe('WbContextMenu', () => {
  it('★ open 后面板渲染在 body，且坐标夹取到视口内', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });

    // 在视口外右键（屏幕右下角之外）：菜单必须整体收进来而不是被切掉
    await openMenu(wrapper, 9999, 9999);

    const panel = findPanel() as HTMLElement;
    const left = Number.parseFloat(panel.style.left);
    const top = Number.parseFloat(panel.style.top);
    expect(left).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(top).toBeLessThanOrEqual(window.innerHeight - 8);
  });

  it('点击菜单项抛出 select 并关闭', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    menuItems()[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushDom();

    expect(wrapper.emitted('select')?.[0]).toEqual(['edit']);
    await waitForClosed();
  });

  it('禁用项不抛事件', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    menuItems()[2]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await flushDom();

    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('Esc 关闭且不冒泡到底层浮层', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    // 模拟底层浮层（弹窗 / 抽屉）的全局 Esc 监听：
    // 右键菜单可能开在它们之上，Esc 关自己时不能把底层也带走
    const bubbled = vi.fn();
    document.addEventListener('keydown', bubbled);

    findPanel()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushDom();

    expect(findPanel()).toBeNull();
    expect(bubbled).not.toHaveBeenCalled();

    document.removeEventListener('keydown', bubbled);
  });

  it('点击外部关闭', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await waitForClosed();
  });

  it('滚动时关闭（菜单锚定的是打开时的点）', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    window.dispatchEvent(new Event('scroll'));
    await waitForClosed();
  });

  it('方向键在菜单项间移动焦点，禁用项被跳过', async () => {
    const wrapper = mount(WbContextMenu, { props: { items: ITEMS } });
    await openMenu(wrapper);

    const panel = findPanel() as HTMLElement;
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(menuItems()[0]);

    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(menuItems()[1]);

    // 第三项是禁用项，不在可聚焦列表里 —— 再往下只能停在最后一项
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(menuItems()[1]);
  });
});
