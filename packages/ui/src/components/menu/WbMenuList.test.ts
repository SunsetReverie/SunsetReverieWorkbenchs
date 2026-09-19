import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WbMenuList from './WbMenuList.vue';

/**
 * 菜单就地渲染（不 Teleport），断言用 wrapper 即可；
 * 但仍要卸载组件 —— 用 `attachTo: document.body` 的用例会把节点留在 body 里。
 */
enableAutoUnmount(afterEach);

/** 菜单项：叶子项 / 带子菜单的容器项 / 禁用项 */
const ITEMS = [
  { key: 'edit', label: '编辑' },
  {
    key: 'priority',
    label: '优先级',
    children: [
      { key: 'priority:high', label: '高优先级' },
      { key: 'priority:mid', label: '中优先级' },
    ],
  },
  { key: 'locked', label: '禁用项', disabled: true },
];

/** 等渲染稳定（子菜单要等 nextTick 才进 DOM） */
async function flushDom(): Promise<void> {
  await nextTick();
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** 取第 n 个顶层菜单项（点击 / 键盘的 handler 绑在按钮上） */
function topItem(wrapper: ReturnType<typeof mount>, index: number) {
  return wrapper.findAll('.wb-menu__item')[index]!;
}

/**
 * 取第 n 个菜单行。
 *
 * ⚠️ hover 相关的事件**必须派发在行上**：mouseenter / mouseleave 按标准
 * 是**不冒泡**的，`trigger` 会照此构造事件 —— 派发在按钮上永远到不了行。
 */
function topRow(wrapper: ReturnType<typeof mount>, index: number) {
  return wrapper.findAll('.wb-menu__row')[index]!;
}

describe('WbMenuList', () => {
  it('叶子项点击抛出 select', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topItem(wrapper, 0).trigger('click');

    expect(wrapper.emitted('select')?.[0]).toEqual([ITEMS[0]]);
  });

  it('禁用项不抛事件', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topItem(wrapper, 2).trigger('click');

    expect(wrapper.emitted('select')).toBeUndefined();
  });

  it('★ 容器项点击是展开子菜单，而不是抛 select', async () => {
    // 触屏没有 hover，点击是那里唯一的展开方式；
    // 若容器也抛 select，调用方会收到一个它不认识的 key
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topItem(wrapper, 1).trigger('click');

    expect(wrapper.emitted('select')).toBeUndefined();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(true);
  });

  it('再次点击容器项收起子菜单', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topItem(wrapper, 1).trigger('click');
    await topItem(wrapper, 1).trigger('click');

    expect(wrapper.find('.wb-menu--sub').exists()).toBe(false);
  });

  it('子菜单项点击抛出子项的 select', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topItem(wrapper, 1).trigger('click');
    await flushDom();

    const subItems = wrapper.findAll('.wb-menu--sub .wb-menu__item');
    expect(subItems).toHaveLength(2);

    await subItems[0]!.trigger('click');
    expect(wrapper.emitted('select')?.[0]).toEqual([ITEMS[1]!.children![0]]);
  });

  it('鼠标移入容器展开子菜单，移入叶子项收起', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topRow(wrapper, 1).trigger('mouseenter');
    await flushDom();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(true);

    await topRow(wrapper, 0).trigger('mouseenter');
    await flushDom();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(false);
  });

  it('鼠标离开菜单行收起子菜单', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS } });

    await topRow(wrapper, 1).trigger('mouseenter');
    await flushDom();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(true);

    // 子菜单挂在行内部，所以「离开行」= 真正离开整块区域
    await topRow(wrapper, 1).trigger('mouseleave');
    await flushDom();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(false);
  });

  it('→ 展开子菜单并聚焦首项，← 收起', async () => {
    // attachTo 是必须的：脱离 document 的元素 focus() 不会成为 activeElement
    const wrapper = mount(WbMenuList, { props: { items: ITEMS }, attachTo: document.body });

    await topItem(wrapper, 1).trigger('keydown', { key: 'ArrowRight' });
    await flushDom();

    const subItems = wrapper.findAll('.wb-menu--sub .wb-menu__item');
    expect(subItems).toHaveLength(2);
    expect(document.activeElement).toBe(subItems[0]!.element);

    await topItem(wrapper, 1).trigger('keydown', { key: 'ArrowLeft' });
    await flushDom();
    expect(wrapper.find('.wb-menu--sub').exists()).toBe(false);
  });

  it('子菜单贴屏幕右缘时翻到父项左侧', async () => {
    const wrapper = mount(WbMenuList, { props: { items: ITEMS }, attachTo: document.body });

    // jsdom 的 getBoundingClientRect 恒为 0，这里伪造「右边已经顶到屏幕」的情形
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ right: window.innerWidth } as DOMRect);

    await topRow(wrapper, 1).trigger('mouseenter');
    await flushDom();

    expect(wrapper.find('.wb-menu--sub').classes()).toContain('is-flipped');

    spy.mockRestore();
  });
});
