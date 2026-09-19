import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import WbTextarea from './WbTextarea.vue';

/**
 * 原生 textarea 的编辑行为与键盘语义**信任浏览器**，
 * 这里只测我们自己的部分：事件转发、属性透传、以及 focus() 的暴露。
 */

describe('WbTextarea', () => {
  it('输入转发为 update:modelValue', async () => {
    const wrapper = mount(WbTextarea, { props: { modelValue: '' } });

    await wrapper.find('textarea').setValue('补充暗色主题与移动端断点');

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['补充暗色主题与移动端断点']);
  });

  it('rows 落到原生元素上（决定初始高度）', () => {
    const wrapper = mount(WbTextarea, { props: { rows: 5 } });

    expect(wrapper.find('textarea').attributes('rows')).toBe('5');
  });

  it('无 aria-label 时回退到 placeholder 作为无障碍名称', () => {
    const wrapper = mount(WbTextarea, { props: { placeholder: '描述（可留空）' } });

    expect(wrapper.find('textarea').attributes('aria-label')).toBe('描述（可留空）');
  });

  it('disabled 时原生元素禁用', () => {
    const wrapper = mount(WbTextarea, { props: { disabled: true } });

    expect((wrapper.find('textarea').element as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('resizable=false 时挂上固定高度类，交给样式禁用拖拽', () => {
    const wrapper = mount(WbTextarea, { props: { resizable: false } });

    expect(wrapper.classes()).toContain('wb-textarea--fixed');
  });

  it('暴露 focus()（根节点是 div，autofocus 属性不会生效）', () => {
    const wrapper = mount(WbTextarea, { attachTo: document.body });

    (wrapper.vm as unknown as { focus: () => void }).focus();

    expect(document.activeElement).toBe(wrapper.find('textarea').element);

    wrapper.unmount();
  });

  it('maxlength 透传到原生元素（超长在输入时就挡住，不必等提交报错）', () => {
    const wrapper = mount(WbTextarea, { props: { maxlength: 5000 } });

    expect(wrapper.find('textarea').attributes('maxlength')).toBe('5000');
  });
});
