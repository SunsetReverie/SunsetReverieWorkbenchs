import { computed, shallowRef, type ComputedRef, type Ref } from 'vue';
import { BREAKPOINTS, type Breakpoint } from '@workbench/shared';
import {
  isPhone as isPhoneBp,
  isTablet as isTabletBp,
  isTouchFirst as isTouchFirstBp,
  resolveBreakpoint,
} from '../theme/breakpoints';
import { applyBreakpoint } from '../theme/apply-theme';

/**
 * 当前断点。**模块级单例**：整个应用只用一套监听器。
 *
 * 为什么不用「每次调用都建一套 matchMedia」：那样 20 个组件调用就会建 20 套监听，
 * 缩放窗口时同时触发 80 次回调。单例方案从根本上避免了泄漏与重复。
 */
const bp = shallowRef<Breakpoint>('xs');
let initialized = false;
const teardown: Array<() => void> = [];

/** 初始化监听器（首次调用 useBreakpoint 时执行，只执行一次） */
function ensureInitialized(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // 逐个断点监听：只要该 min-width 的匹配状态变化，就重算当前档位
  const entries = (Object.keys(BREAKPOINTS) as Array<keyof typeof BREAKPOINTS>).map((key) => {
    const mql = window.matchMedia(`(min-width: ${BREAKPOINTS[key]}px)`);
    const onChange = (): void => {
      bp.value = resolveBreakpoint(window.innerWidth);
      applyBreakpoint(bp.value);
    };
    mql.addEventListener('change', onChange);
    teardown.push(() => mql.removeEventListener('change', onChange));
    return mql;
  });

  // 首帧同步读取，避免手机档闪一下桌面布局（与 FOUC 处理同思路）
  bp.value = resolveBreakpoint(window.innerWidth);
  applyBreakpoint(bp.value);

  // 兜底：极少数浏览器在横竖屏切换时不一定触发上面某个 mql 的 change
  const onResize = (): void => {
    const next = resolveBreakpoint(window.innerWidth);
    if (next !== bp.value) {
      bp.value = next;
      applyBreakpoint(next);
    }
  };
  window.addEventListener('resize', onResize, { passive: true });
  teardown.push(() => window.removeEventListener('resize', onResize));

  void entries;
}

/**
 * 响应式断点。
 *
 * ⚠️ 关键约束（见 docs/响应式适配方案.md §7.1）：
 * - **必须监听变化**，不能只在初始化时读一次，否则平板横竖屏切换、
 *   桌面缩窗之后 `v-if` 分支不会更新；
 * - 一律用断点判断，**不做 UA 嗅探**；
 * - 同时把结果写入 `<html data-bp>`，供「只在某档生效」的 CSS 使用。
 *
 * @returns 当前档位与常用派生布尔值
 */
export function useBreakpoint(): {
  bp: Ref<Breakpoint>;
  isPhone: ComputedRef<boolean>;
  isTablet: ComputedRef<boolean>;
  isTouchFirst: ComputedRef<boolean>;
} {
  ensureInitialized();
  return {
    bp,
    isPhone: computed(() => isPhoneBp(bp.value)),
    isTablet: computed(() => isTabletBp(bp.value)),
    isTouchFirst: computed(() => isTouchFirstBp(bp.value)),
  };
}

/** 供测试使用：重置单例状态（仅测试环境调用） */
export function resetBreakpointForTest(): void {
  teardown.forEach((fn) => fn());
  teardown.length = 0;
  initialized = false;
  bp.value = 'xs';
}
