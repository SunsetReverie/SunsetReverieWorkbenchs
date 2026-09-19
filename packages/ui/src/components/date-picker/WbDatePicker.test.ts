import { mount, enableAutoUnmount, flushPromises } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WbDatePicker from './WbDatePicker.vue';

/**
 * 面板通过 Teleport 渲染在 body 下，因此查找与断言都要走 `document.body`。
 *
 * 也正因为渲染在 body 下，**用例结束后必须卸载组件**：
 * test-utils 默认不卸载，上一个用例留在 body 里的面板会让下一个用例
 * 的 `findPanel()` 命中残留节点 —— 症状是「单跑能过、连跑必挂」。
 */
enableAutoUnmount(afterEach);

/**
 * 固定系统时间。
 *
 * 本组件的很多行为都以「今天」为基准（默认展示的月份、今天/明天 文案、
 * 点选的日期落在哪张网格里）。跟着真实时钟跑的话，用例会在
 * 月末、周初这些边界上随机挂掉 —— 而且失败信息看起来完全像是组件坏了。
 */
const NOW = new Date(2026, 8, 20, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

/** 查找已挂载到 body 的面板 */
function findPanel(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('.wb-dp__panel');
}

/** 打开面板并等浮层渲染完成（定位计算在 nextTick 之后） */
async function openPanel(wrapper: ReturnType<typeof mount>): Promise<void> {
  await wrapper.find('.wb-dp__trigger').trigger('click');
  await flushPromises();
}

/**
 * 点击面板里的某一天。
 *
 * @param day 日（2026-09）
 */
async function clickDay(day: number): Promise<void> {
  const ts = new Date(2026, 8, day).getTime();
  const button = findPanel()?.querySelector<HTMLElement>(`[data-day="${ts}"]`);
  expect(button).not.toBeNull();
  button?.click();
  await flushPromises();
}

/** 面板里的某一天按钮 */
function dayButton(day: number): HTMLButtonElement | null {
  const ts = new Date(2026, 8, day).getTime();
  return findPanel()?.querySelector<HTMLButtonElement>(`[data-day="${ts}"]`) ?? null;
}

describe('WbDatePicker', () => {
  it('点击触发器打开面板', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    expect(findPanel()).toBeNull();

    await openPanel(wrapper);

    expect(findPanel()).not.toBeNull();
  });

  it('选中某天后抛出的值是该日的本地 00:00（不是当前时刻、也不是 UTC）', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    await openPanel(wrapper);
    await clickDay(25);

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([new Date(2026, 8, 25).getTime()]);
  });

  it('纯日期模式点选后自动收起面板', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    await openPanel(wrapper);
    await clickDay(25);

    expect(findPanel()).toBeNull();
  });

  it('includeTime：勾选「指定时刻」后点选，值带上默认的 09:00', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: null, includeTime: true } });

    await openPanel(wrapper);
    findPanel()?.querySelector<HTMLElement>('.wb-switch')?.click();
    await flushPromises();
    await clickDay(25);

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([
      new Date(2026, 8, 25, 9, 0, 0).getTime(),
    ]);
  });

  it('includeTime 但未勾选「指定时刻」时，值仍是当天 00:00', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: null, includeTime: true } });

    await openPanel(wrapper);
    await clickDay(25);

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([new Date(2026, 8, 25).getTime()]);
  });

  it('includeTime 下点选后不收起面板（用户多半还要接着调时刻）', async () => {
    const wrapper = mount(WbDatePicker, {
      props: { modelValue: NOW.getTime(), includeTime: true },
    });

    await openPanel(wrapper);
    await clickDay(25);

    expect(findPanel()).not.toBeNull();
  });

  it('打开时回显已有值的时刻', async () => {
    const value = new Date(2026, 8, 20, 18, 30, 0).getTime();
    const wrapper = mount(WbDatePicker, { props: { modelValue: value, includeTime: true } });

    await openPanel(wrapper);

    const inputs = findPanel()?.querySelectorAll<HTMLInputElement>('.wb-dp__time-input');
    expect(inputs?.[0]?.value).toBe('18');
    expect(inputs?.[1]?.value).toBe('30');
  });

  it('早于 min 的日期不可选，min 当天本身可选', async () => {
    const wrapper = mount(WbDatePicker, {
      props: { modelValue: NOW.getTime(), min: new Date(2026, 8, 18).getTime() },
    });

    await openPanel(wrapper);

    expect(dayButton(17)?.disabled).toBe(true);
    expect(dayButton(18)?.disabled).toBe(false);
  });

  it('Esc 关闭面板（自研浮层的键盘可达必须自己实现并测试）', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    await openPanel(wrapper);
    expect(findPanel()).not.toBeNull();

    findPanel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();

    expect(findPanel()).toBeNull();
  });

  it('方向键在日期之间移动焦点（roving tabindex）', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    await openPanel(wrapper);

    // 打开时焦点落在「今天」上（data-day 存的是当天零点，不是 NOW 那个 12:00）
    expect(document.activeElement?.getAttribute('data-day')).toBe(
      `${new Date(2026, 8, 20).getTime()}`,
    );
    expect(dayButton(20)?.tabIndex).toBe(0);
    expect(dayButton(21)?.tabIndex).toBe(-1);

    findPanel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await flushPromises();

    expect(document.activeElement?.getAttribute('data-day')).toBe(
      `${new Date(2026, 8, 21).getTime()}`,
    );
    expect(dayButton(21)?.tabIndex).toBe(0);
  });

  it('有值时触发器显示相对文案，纯日期不显示时刻', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });
    expect(wrapper.find('.wb-dp__text').text()).toBe('今天');

    await wrapper.setProps({ modelValue: new Date(2026, 8, 25).getTime() });
    expect(wrapper.find('.wb-dp__text').text()).toBe('9月25日');

    // 带时刻时补上 HH:mm
    await wrapper.setProps({
      modelValue: new Date(2026, 8, 25, 18, 30).getTime(),
      includeTime: true,
    });
    expect(wrapper.find('.wb-dp__text').text()).toBe('9月25日 18:30');
  });

  it('清空按钮抛出 null', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });

    await wrapper.find('.wb-dp__clear').trigger('click');

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([null]);
  });

  it('面板里的 Esc 不冒泡到 window（否则会连带关掉外层的编辑弹窗）', async () => {
    const wrapper = mount(WbDatePicker, { props: { modelValue: NOW.getTime() } });
    await openPanel(wrapper);

    // WbModal 就是在 window 上监听 Esc 关闭自己的
    const onWindowKeydown = vi.fn();
    window.addEventListener('keydown', onWindowKeydown);

    findPanel()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();

    window.removeEventListener('keydown', onWindowKeydown);
    expect(onWindowKeydown).not.toHaveBeenCalled();
  });
});
