import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { AccentKey, FontKey, GlassLevel, ThemeMode } from '@workbench/shared';
import {
  applyAppearance,
  getSystemDark,
  persistAppearance,
  readStoredAppearance,
  resolveTheme,
  watchSystemTheme,
  type ResolvedTheme,
} from '../theme/apply-theme';

/**
 * 外观状态（主题 / 配色 / 玻璃浓度 / 字体）。
 *
 * 设计要点：
 * - 状态变化只做两件事：写 `<html>` 的 data-* 属性、写 localStorage。
 *   **不做任何组件级重渲染** —— 样式切换完全由 CSS 变量完成，切换成本接近 0。
 * - 每个必填属性都会被无条件写入，避免「切配色后旧变量残留」。
 * - 系统主题监听在 store 首次创建时注册一次，生命周期与应用一致
 *   （store 是单例，不存在泄漏；这也避免了组件反复挂载导致监听器累积）。
 */
export const useThemeStore = defineStore('wb-theme', () => {
  const initial = readStoredAppearance();

  /** 主题模式：light / dark / auto（跟随系统） */
  const mode = ref<ThemeMode>(initial.theme);
  /** 配色方案 key */
  const accent = ref<AccentKey>(initial.accent);
  /** 全局玻璃浓度 */
  const glass = ref<GlassLevel>(initial.glass);
  /** 界面字体 key */
  const font = ref<FontKey>(initial.font);
  /** 系统当前是否为暗色（仅 mode === 'auto' 时影响结果） */
  const systemDark = ref(getSystemDark());

  /** 实际生效的主题（auto 已解析） */
  const resolved = computed<ResolvedTheme>(() => resolveTheme(mode.value, systemDark.value));

  /** 当前是否为暗色（供需要分支判断的极少数场景使用） */
  const isDark = computed(() => resolved.value === 'dark');

  /** 当前外观状态快照（供持久化与上报服务端） */
  const state = computed(() => ({
    theme: mode.value,
    accent: accent.value,
    glass: glass.value,
    font: font.value,
  }));

  // 系统主题变化 → 更新 systemDark；resolved 会自动跟着变
  watchSystemTheme((dark) => {
    systemDark.value = dark;
  });

  // 任一项变化 → 写入 DOM（immediate 保证首帧就有正确的属性）
  watch(
    [resolved, accent, glass, font],
    () => {
      applyAppearance(state.value, resolved.value);
    },
    { immediate: true },
  );

  // 任一项变化 → 持久化（首次不写，避免无意义的写入）
  watch([mode, accent, glass, font], () => persistAppearance(state.value));

  /**
   * 设置主题模式。
   * @param next 新的主题模式
   */
  function setTheme(next: ThemeMode): void {
    mode.value = next;
  }

  /**
   * 在 light / dark 之间切换。
   *
   * ⚠️ 判断依据必须是**当前实际生效的主题**（`resolved`），而不是系统偏好（`systemDark`）。
   * 用系统偏好判断会得到一个单向开关：系统是浅色时点第一次变暗，
   * 之后每次点击都把 mode 重新设成 `dark` —— 表现为「切到深色后再也回不到浅色」。
   *
   * 顺带这也让 `auto` 模式的行为符合直觉：用户在 auto 下主动点击，
   * 期望的是切到**与眼前所见相反**的一档，而不是与系统相反。
   */
  function toggleTheme(): void {
    mode.value = resolved.value === 'dark' ? 'light' : 'dark';
  }

  /**
   * 设置配色方案。
   * @param next 配色 key
   */
  function setAccent(next: AccentKey): void {
    accent.value = next;
  }

  /**
   * 设置全局玻璃浓度。
   * @param next 浓度档位（off 为纯色降级）
   */
  function setGlass(next: GlassLevel): void {
    glass.value = next;
  }

  /**
   * 设置界面字体。
   * @param next 字体 key
   */
  function setFont(next: FontKey): void {
    font.value = next;
  }

  /**
   * 用服务端的设置覆盖本地外观（登录后同步）。
   *
   * 只在字段确实存在时覆盖，避免服务端返回不完整数据时把本地值清空。
   *
   * @param partial 服务端返回的外观设置片段
   */
  function hydrateFromServer(partial: {
    theme?: ThemeMode;
    accent?: AccentKey;
    glass?: GlassLevel;
    font?: FontKey;
  }): void {
    if (partial.theme) mode.value = partial.theme;
    if (partial.accent) accent.value = partial.accent;
    if (partial.glass) glass.value = partial.glass;
    if (partial.font) font.value = partial.font;
  }

  return {
    mode,
    accent,
    glass,
    font,
    systemDark,
    resolved,
    isDark,
    state,
    setTheme,
    toggleTheme,
    setAccent,
    setGlass,
    setFont,
    hydrateFromServer,
  };
});
