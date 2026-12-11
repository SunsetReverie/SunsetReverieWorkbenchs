import {
  ACCENT_KEYS,
  APPEARANCE_STORAGE_KEYS,
  DEFAULT_APPEARANCE,
  FONT_KEYS,
  GLASS_LEVELS,
  THEME_MODES,
  type AccentKey,
  type FontKey,
  type GlassLevel,
  type ThemeMode,
} from '@workbench/shared';
import type { Breakpoint } from './breakpoints';

/**
 * 外观状态（用户可切换的四项）。
 * 注意：断点不是外观，不在这里。
 */
export interface AppearanceState {
  /** 主题模式（auto 表示跟随系统） */
  theme: ThemeMode;
  /** 配色方案 key */
  accent: AccentKey;
  /** 全局玻璃浓度 */
  glass: GlassLevel;
  /** 界面字体 key */
  font: FontKey;
}

/** 实际生效的主题（auto 已解析为 light / dark） */
export type ResolvedTheme = 'light' | 'dark';

/** 默认外观（来自 shared，保证与后端默认值一致） */
export const DEFAULT_APPEARANCE_STATE: AppearanceState = {
  theme: DEFAULT_APPEARANCE.theme,
  accent: DEFAULT_APPEARANCE.accent,
  glass: DEFAULT_APPEARANCE.glass,
  font: DEFAULT_APPEARANCE.font,
};

/**
 * 把主题模式解析为实际主题。
 *
 * @param mode 主题模式（可能是 auto）
 * @param systemDark 系统当前是否为暗色
 * @returns 实际生效的主题
 */
export function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (mode === 'auto') return systemDark ? 'dark' : 'light';
  return mode;
}

/**
 * 读取系统是否为暗色偏好。
 *
 * @returns 系统当前是否为暗色（无 matchMedia 的环境返回 false）
 */
export function getSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/**
 * 订阅系统主题变化（仅在 theme === 'auto' 时有意义）。
 *
 * ⚠️ 调用方**必须在组件卸载时调用返回的取消函数**，
 * 否则热更新会不断累积监听器。
 *
 * @param handler 系统主题变化时的回调，参数为新的是否暗色
 * @returns 取消订阅的函数
 */
export function watchSystemTheme(handler: (systemDark: boolean) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => undefined;
  }
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = (e: MediaQueryListEvent): void => handler(e.matches);
  mql.addEventListener('change', listener);
  return () => mql.removeEventListener('change', listener);
}

/**
 * 从 localStorage 读取外观偏好。
 *
 * 非法值会被丢弃并回退到默认值 —— localStorage 里的内容可能来自
 * 旧版本或用户手改，不能直接信任。
 *
 * @returns 合法的外观状态（缺项用默认值补齐）
 */
export function readStoredAppearance(): AppearanceState {
  const fallback: AppearanceState = { ...DEFAULT_APPEARANCE_STATE };
  if (typeof localStorage === 'undefined') return fallback;

  try {
    const theme = localStorage.getItem(APPEARANCE_STORAGE_KEYS.theme);
    const accent = localStorage.getItem(APPEARANCE_STORAGE_KEYS.accent);
    const glass = localStorage.getItem(APPEARANCE_STORAGE_KEYS.glass);
    const font = localStorage.getItem(APPEARANCE_STORAGE_KEYS.font);

    return {
      theme: (THEME_MODES as readonly string[]).includes(theme ?? '')
        ? (theme as ThemeMode)
        : fallback.theme,
      accent: (ACCENT_KEYS as readonly string[]).includes(accent ?? '')
        ? (accent as AccentKey)
        : fallback.accent,
      glass: (GLASS_LEVELS as readonly string[]).includes(glass ?? '')
        ? (glass as GlassLevel)
        : fallback.glass,
      font: (FONT_KEYS as readonly string[]).includes(font ?? '')
        ? (font as FontKey)
        : fallback.font,
    };
  } catch {
    // 隐私模式下 localStorage 会抛错
    return fallback;
  }
}

/**
 * 持久化外观偏好。
 *
 * @param state 要写入的外观状态
 */
export function persistAppearance(state: AppearanceState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEYS.theme, state.theme);
    localStorage.setItem(APPEARANCE_STORAGE_KEYS.accent, state.accent);
    localStorage.setItem(APPEARANCE_STORAGE_KEYS.glass, state.glass);
    localStorage.setItem(APPEARANCE_STORAGE_KEYS.font, state.font);
  } catch {
    // 存储不可用（隐私模式 / 配额满）时静默失败，本次会话仍然生效
  }
}

/**
 * 把外观状态写入 `<html>` 的 data-* 属性。
 *
 * 这是**全项目唯一**允许直接操作 `document.documentElement` 的地方 ——
 * 页面与组件都不许自己改，否则主题切换会变得无法追踪。
 *
 * 四个属性都会无条件写入（不只是变化的那一项），
 * 避免「从 A 配色切到 B 时 A 独有变量残留」这类极难排查的问题。
 *
 * @param state 外观状态
 * @param resolved 已解析的实际主题（light / dark）
 */
export function applyAppearance(state: AppearanceState, resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const el = document.documentElement;
  el.dataset.theme = resolved;
  el.dataset.accent = state.accent;
  el.dataset.glass = state.glass;
  el.dataset.font = state.font;
  void state.theme; // 模式本身不落到 DOM，只落在 store 与 localStorage
}

/**
 * 把当前断点写入 `<html data-bp>`。
 *
 * 供「只在某档生效」的 CSS 使用，例如把移动档的图标按钮放大到 44px：
 * `[data-bp='xs'] .wb-icon-button { width: 44px; height: 44px; }`
 *
 * @param bp 断点档位
 */
export function applyBreakpoint(bp: Breakpoint): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.bp = bp;
}
