import { mount, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import WbPopover from './WbPopover.vue';

/**
 * WbPopover 的浮层通过 Teleport 渲染在 body 下，
 * 因此断言要用 `document.body` 而不是 wrapper。
 *
 * 也正因为渲染在 body 下，**用例结束后必须卸载组件**：
 * test-utils 默认不卸载，上一个用例留在 body 里的浮层会让
 * 下一个用例的 `findPanel()` 直接命中残留节点 —— 这类污染
 * 的症状是「单跑能过、连跑必挂」，非常难查。
 */
enableAutoUnmount(afterEach);

/** 查找已挂载到 body 的浮层面板 */
function findPanel(): Element | null {
  return document.body.querySelector('.wb-popover');
}

describe('WbPopover', () => {
  it('键盘 Enter / Space 可打开（自研组件的键盘可达必须自己实现并测试）', async () => {
    const wrapper = mount(WbPopover, {
      slots: {
        trigger: '<button type="button">触发</button>',
        default: '<div class="panel-body">内容</div>',
      },
    });

    expect(findPanel()).toBeNull();

    await wrapper.find('.wb-popover__trigger').trigger('keydown', { key: 'Enter' });
    await Promise.resolve(); // 等 nextTick（浮层渲染）与定位计算

    expect(findPanel()).not.toBeNull();
  });

  it('Esc 关闭', async () => {
    const wrapper = mount(WbPopover, {
      slots: { trigger: '<button type="button">触发</button>', default: '<div>内容</div>' },
    });
    const trigger = wrapper.find('.wb-popover__trigger');

    await trigger.trigger('keydown', { key: 'Enter' });
    await Promise.resolve();
    expect(findPanel()).not.toBeNull();

    await trigger.trigger('keydown', { key: 'Escape' });
    await Promise.resolve();
    expect(findPanel()).toBeNull();
  });

  it('点击触发元素切换，事件同时抛 open / update:modelValue', async () => {
    const wrapper = mount(WbPopover, {
      slots: { trigger: '<button type="button">触发</button>', default: '<div>内容</div>' },
    });

    await wrapper.find('.wb-popover__trigger').trigger('click');
    expect(wrapper.emitted('open')).toHaveLength(1);
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([true]);

    await wrapper.find('.wb-popover__trigger').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(wrapper.emitted('update:modelValue')?.[1]).toEqual([false]);
  });

  it('manual 模式不响应点击（由调用方接管）', async () => {
    const wrapper = mount(WbPopover, {
      props: { trigger: 'manual' },
      slots: { trigger: '<button type="button">触发</button>', default: '<div>内容</div>' },
    });

    await wrapper.find('.wb-popover__trigger').trigger('click');

    expect(findPanel()).toBeNull();
    expect(wrapper.emitted('open')).toBeUndefined();
  });
});
