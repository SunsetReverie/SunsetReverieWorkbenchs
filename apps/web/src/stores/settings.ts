import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import type { AccentKey, GlassLevel, Settings, ThemeMode } from '@workbench/shared';
import { api } from '../api/client';
import { useThemeStore } from '@workbench/ui';

/** 外观三态回写到服务端的防抖延迟（毫秒） */
const SAVE_DEBOUNCE_MS = 600;

/**
 * 设置（配置中心）前端状态。
 *
 * 职责是把「本地即时生效」与「服务端持久化」两件事接起来：
 * - 读取：登录后拉一次服务端设置，用它覆盖本地默认值；
 * - 写入：外观变化防抖回写服务端，避免连点调色板产生一串请求。
 *
 * 本地仍保留 localStorage 副本 —— 它是**首屏防闪烁**的前提
 * （见 design/README.md 与 index.html 的内联脚本），
 * 服务端设置只在登录后才有意义，两者不是替代关系。
 */
export const useSettingsStore = defineStore('settings', () => {
  const theme = useThemeStore();

  /** 是否已从服务端加载过（未加载前不回写，避免用本地默认值覆盖服务端） */
  const loaded = ref(false);
  /** 服务端返回的完整设置（含默认值），供非外观模块按 key 读取 */
  const data = ref<Settings | null>(null);
  /** 是否正在保存 */
  const saving = ref(false);
  /** 最近一次保存失败的原因（用于界面提示，不阻断操作） */
  const lastError = ref<string | null>(null);

  /** 防抖计时器 */
  let saveTimer: number | null = null;

  /**
   * 从服务端加载设置并应用到外观。
   *
   * 失败时不抛错：设置读不到不应该让整个应用进不去，
   * 本地 localStorage 的外观仍然可用。
   *
   * @returns 是否加载成功
   */
  async function load(): Promise<boolean> {
    try {
      const remote = await api.get<Settings>('/settings');
      data.value = remote;
      theme.hydrateFromServer({
        theme: remote['appearance.theme'] as ThemeMode,
        accent: remote['appearance.accent'] as AccentKey,
        glass: remote['appearance.glassLevel'] as GlassLevel,
      });
      loaded.value = true;
      return true;
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : '读取设置失败';
      return false;
    }
  }

  /**
   * 立即写入若干设置项（不做防抖）。
   *
   * 与外观的防抖回写分开：外观是「连续拖动色板」这类高频操作，必须防抖；
   * 而调用这个方法的是**状态切换**（开始/暂停/结束番茄），次数少且每次都有意义，
   * 防抖反而会让「刚暂停就关页面」丢失最后的写入。
   *
   * @param entries 设置项（key 为点号路径）
   * @returns 是否写入成功
   */
  async function setKeys(entries: Record<string, unknown>): Promise<boolean> {
    saving.value = true;
    lastError.value = null;
    try {
      await api.patch('/settings', entries);
      // 同步本地副本：否则下一次读 `data` 会拿到写入前的旧值，
      // 而调用方可能刚写下就立刻读回（例如刷新后立即恢复计时状态）
      if (data.value) data.value = { ...data.value, ...entries } as Settings;
      return true;
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : '保存设置失败';
      return false;
    } finally {
      saving.value = false;
    }
  }

  /** 退出登录时复位，避免下一个会话沿用上一个的标记 */
  function reset(): void {
    loaded.value = false;
    data.value = null;
    lastError.value = null;
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
  }

  /** 把当前外观回写服务端（内部用，已做防抖与容错） */
  async function persistAppearance(): Promise<void> {
    saving.value = true;
    lastError.value = null;
    try {
      await api.patch('/settings', {
        'appearance.theme': theme.mode,
        'appearance.accent': theme.accent,
        'appearance.glassLevel': theme.glass,
      });
    } catch (error) {
      // 回写失败不打断用户操作：本地已经生效，下次变更会重试
      lastError.value = error instanceof Error ? error.message : '保存设置失败';
    } finally {
      saving.value = false;
    }
  }

  watch(
    () => [theme.mode, theme.accent, theme.glass],
    () => {
      // 未加载完成前的变化（含 hydrate 自身触发的）一律不回写
      if (!loaded.value) return;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => void persistAppearance(), SAVE_DEBOUNCE_MS);
    },
  );

  return { loaded, data, saving, lastError, load, setKeys, reset };
});
