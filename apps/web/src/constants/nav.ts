import type { NAV_ENTRY_KEYS } from '@workbench/shared';
import type { NavEntry } from './modules';

/** 侧栏导航项的 key（从契约常量派生，与设置项 `sidebar.navs` 同源） */
export type NavEntryKey = (typeof NAV_ENTRY_KEYS)[number];

/**
 * 侧栏定义已从统一模块注册表派生。
 *
 * 这里保留文件与导出名，是为了不触碰 DefaultLayout / SettingsView 的引用；
 * 「有哪些菜单」的唯一出处现在是 `constants/modules.ts` → shared `MODULE_ENTRIES`。
 * 用户偏好仍只存 key 数组，图标、文案、路由改动不触发数据迁移。
 */
export type { NavEntry };
export { NAV_SOURCE } from './modules';
