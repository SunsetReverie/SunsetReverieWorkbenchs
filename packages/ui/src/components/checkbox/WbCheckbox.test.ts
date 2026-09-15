import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import WbCheckbox from './WbCheckbox.vue';

/**
 * WbCheckbox 的关键实现是「视觉隐藏的原生 input + 自绘方块」，
 * 因此语义与键盘行为**信任原生**，这里只测我们自己的部分：
 * 事件是否正确转发、indeterminate 是否只影响展示。
 */

describe('WbCheckbox', () => {
  it('勾选变化转发为 update:modelValue 与 change', async () => {
    const wrapper = mount(WbCheckbox, { props: { label: '选项', modelValue: false } });
    const input = wrapper.find('input[type="checkbox"]');

    await input.setValue(true);

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([true]);
    expect(wrapper.emitted('change')?.[0]).toEqual([true]);
  });

  it('disabled 时不产生事件', async () => {
    const wrapper = mount(WbCheckbox, {
      props: { label: '禁用', modelValue: false, disabled: true },
    });
    const input = wrapper.find('input[type="checkbox"]');

    expect((input.element as HTMLInputElement).disabled).toBe(true);

    await input.setValue(true);
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('indeterminate 时方块进入半选态，但值仍由外部决定', () => {
    const wrapper = mount(WbCheckbox, {
      props: { label: '半选', modelValue: false, indeterminate: true },
    });

    expect(wrapper.find('.wb-checkbox__box').classes()).toContain('is-indeterminate');
    // 半选只是展示态：input 的 checked 必须与 modelValue 一致，不能被 indeterminate 带偏
    expect((wrapper.find('input').element as HTMLInputElement).checked).toBe(false);
  });

  it('label 同时支持 prop 与插槽', () => {
    const byProp = mount(WbCheckbox, { props: { label: '来自 prop' } });
    expect(byProp.text()).toContain('来自 prop');

    const bySlot = mount(WbCheckbox, {
      props: { label: '会被覆盖' },
      slots: { default: '来自插槽' },
    });
    expect(bySlot.text()).toContain('来自插槽');
    expect(bySlot.text()).not.toContain('会被覆盖');
  });
});
