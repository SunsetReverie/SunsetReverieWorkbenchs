import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { beforeEach, describe, expect, it } from 'vitest';
import { APPEARANCE_STORAGE_KEYS } from '@workbench/shared';
import { useThemeStore } from './useTheme';

/**
 * 外观 store 的行为测试。
 *
 * 重点覆盖 `toggleTheme`：它曾经是个**单向开关** ——
 * 判断依据写成了系统偏好（`systemDark`）而不是当前生效主题，
 * 于是系统为浅色时，第一次点击变暗、之后每次点击都重新设成 dark，
 * 用户再也回不到浅色。
 *
 * jsdom 不实现 `matchMedia`，因此这里 `systemDark` 恒为 false（= 系统浅色），
 * 恰好就是能复现该缺陷的环境。
 */

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

describe('toggleTheme', () => {
  it('连续切换应当在 light / dark 之间往返，而不是卡在 dark', () => {
    const theme = useThemeStore();
    theme.setTheme('auto');

    // 系统浅色 → auto 解析为 light
    expect(theme.resolved).toBe('light');

    theme.toggleTheme();
    expect(theme.mode).toBe('dark');

    // 修复前这一步会再次得到 'dark'
    theme.toggleTheme();
    expect(theme.mode).toBe('light');

    theme.toggleTheme();
    expect(theme.mode).toBe('dark');
  });

  it('显式指定 dark 时也能切回 light', () => {
    const theme = useThemeStore();
    theme.setTheme('dark');

    theme.toggleTheme();

    expect(theme.mode).toBe('light');
  });

  it('系统为浅色时，从 dark 切走应得到 light 而不是 dark', () => {
    const theme = useThemeStore();
    theme.setTheme('dark');

    theme.toggleTheme();
    expect(theme.resolved).toBe('light');
  });
});

describe('外观落到 DOM 与 localStorage', () => {
  it('data-theme 写入 <html>，且 mode=auto 时写的是解析后的值', async () => {
    const theme = useThemeStore();
    theme.setTheme('dark');
    await nextTick();
    expect(document.documentElement.dataset.theme).toBe('dark');

    theme.setTheme('auto');
    await nextTick();
    // auto 不写 'auto' 到 DOM：CSS 只认 light / dark
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('切换后写入 localStorage，供首屏防闪烁脚本读取', async () => {
    const theme = useThemeStore();
    theme.setTheme('dark');
    await nextTick();

    expect(localStorage.getItem(APPEARANCE_STORAGE_KEYS.theme)).toBe('dark');

    theme.toggleTheme();
    await nextTick();
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEYS.theme)).toBe('light');
  });

  it('四个属性一起写入，避免切换配色后旧变量残留', async () => {
    const theme = useThemeStore();
    theme.setAccent('ocean');
    theme.setGlass('rich');
    theme.setFont('google');
    await nextTick();

    expect(document.documentElement.dataset.accent).toBe('ocean');
    expect(document.documentElement.dataset.glass).toBe('rich');
    expect(document.documentElement.dataset.font).toBe('google');
    expect(localStorage.getItem(APPEARANCE_STORAGE_KEYS.font)).toBe('google');
  });
});
