import { mount, enableAutoUnmount, type DOMWrapper, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import WbPill from './WbPill.vue';
import type { Option } from '../../types';

enableAutoUnmount(afterEach);

const OPTIONS: Option<string>[] = [
  { value: 'all', label: '全部 12' },
  { value: 'today', label: '今天 3' },
  { value: 'locked', label: '禁用项', disabled: true },
];

/**
 * 取第 index 个胶囊按钮。
 *
 * `noUncheckedIndexedAccess` 下数组下标类型是「可能 undefined」，
 * 用显式守卫而不是 `!`：元素真的缺失时能给出可读的失败信息。
 *
 * @param wrapper 已挂载的组件
 * @param index 下标
 * @returns 对应的 DOMWrapper
 */
function pill(wrapper: VueWrapper, index: number): DOMWrapper<Element> {
  const item = wrapper.findAll('.wb-pill')[index];
  if (item === undefined) throw new Error(`胶囊按钮 ${index} 不存在`);
  return item;
}

describe('WbPill', () => {
  it('点击未选中项时抛出 update:modelValue', async () => {
    const wrapper = mount(WbPill, { props: { options: OPTIONS, modelValue: 'all' } });

    await pill(wrapper, 1).trigger('click');

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['today']);
  });

  it('点击已选中项不触发事件（单选筛选器由「全部」表达不选）', async () => {
    const wrapper = mount(WbPill, { props: { options: OPTIONS, modelValue: 'today' } });

    await pill(wrapper, 1).trigger('click');

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('禁用项不触发事件，且按钮本身 disabled', async () => {
    const wrapper = mount(WbPill, { props: { options: OPTIONS, modelValue: 'all' } });
    const locked = pill(wrapper, 2);

    expect(locked.attributes('disabled')).toBeDefined();

    await locked.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('以单选组语义暴露（role=radio + aria-checked）', () => {
    const wrapper = mount(WbPill, { props: { options: OPTIONS, modelValue: 'today' } });

    expect(wrapper.find('[role="group"]').exists()).toBe(true);
    expect(pill(wrapper, 1).attributes('role')).toBe('radio');
    expect(pill(wrapper, 1).attributes('aria-checked')).toBe('true');
    expect(pill(wrapper, 0).attributes('aria-checked')).toBe('false');
  });
});
