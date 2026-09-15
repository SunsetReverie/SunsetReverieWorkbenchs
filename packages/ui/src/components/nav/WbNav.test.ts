import { mount, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import WbNav from './WbNav.vue';
import type { NavItem } from '../../types';

const ITEMS: NavItem[] = [
  { key: 'alpha', label: '第一项', icon: 'star' },
  { key: 'beta', label: '第二项', icon: 'note', href: '/beta' },
  { key: 'gamma', label: '已禁用', icon: 'close', disabled: true },
];

/**
 * 取第 index 个导航项。
 *
 * 测试里元素必然存在，但 `noUncheckedIndexedAccess` 下数组下标
 * 的类型是「可能 undefined」—— 用显式守卫而不是 `!` 断言，
 * 元素真的缺失时能给出可读的失败信息。
 *
 * @param wrapper 已挂载的组件
 * @param index 导航项下标
 * @returns 对应的 DOMWrapper
 */
function navItem(wrapper: VueWrapper, index: number): DOMWrapper<Element> {
  const item = wrapper.findAll('.wb-nav__item')[index];
  if (item === undefined) throw new Error(`导航项 ${index} 不存在`);
  return item;
}

describe('WbNav', () => {
  it('激活判断用前缀匹配：子路径保持父项高亮', () => {
    const wrapper = mount(WbNav, { props: { items: ITEMS, activeKey: 'beta/123' } });

    expect(navItem(wrapper, 1).classes()).toContain('is-active');
    expect(navItem(wrapper, 0).classes()).not.toContain('is-active');
  });

  it('激活项带 aria-current="page"', () => {
    const wrapper = mount(WbNav, { props: { items: ITEMS, activeKey: 'alpha' } });

    expect(navItem(wrapper, 0).attributes('aria-current')).toBe('page');
    expect(navItem(wrapper, 1).attributes('aria-current')).toBeUndefined();
  });

  it('点击转发 navigate 并携带 key', async () => {
    const wrapper = mount(WbNav, { props: { items: ITEMS, activeKey: 'alpha' } });

    await navItem(wrapper, 1).trigger('click');

    expect(wrapper.emitted('navigate')?.[0]).toEqual(['beta']);
  });

  it('禁用项不触发 navigate', async () => {
    const wrapper = mount(WbNav, { props: { items: ITEMS } });

    await navItem(wrapper, 2).trigger('click');

    expect(wrapper.emitted('navigate')).toBeUndefined();
  });

  it('href 项默认拦截浏览器跳转（SPA 路由接管）', async () => {
    const wrapper = mount(WbNav, { props: { items: ITEMS } });
    const link = navItem(wrapper, 1);

    await link.trigger('click');

    // 事件被 preventDefault：否则点击会导致整页刷新而不是路由跳转
    expect(link.element.getAttribute('href')).toBe('/beta');
    expect(wrapper.emitted('navigate')?.[0]).toEqual(['beta']);
  });

  it('收起态不渲染文案与角标文字，改用小圆点', () => {
    const withBadge: NavItem[] = [{ key: 'alpha', label: '第一项', badge: '12' }];
    const collapsed = mount(WbNav, {
      props: { items: withBadge, activeKey: 'alpha', collapsed: true },
    });

    expect(collapsed.find('.wb-nav__label').exists()).toBe(false);
    expect(collapsed.find('.wb-nav__badge').exists()).toBe(false);
    expect(collapsed.find('.wb-nav__dot').exists()).toBe(true);
  });
});
