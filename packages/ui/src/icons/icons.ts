/**
 * 自绘内联 SVG 图标集。
 *
 * 为什么不引图标字体 / 图标库：
 * - 图标字体会有 FOUC，且无法跟随 `currentColor` 与主题变量；
 * - 图标库体积大而本项目只需要 20~30 个。
 *
 * 每个条目只存 `<svg>` 的**内部标记**，外层 `<svg>` 属性由 `WbIcon` 统一提供
 * （viewBox 24×24、stroke 描边、圆角端点），因此新增图标只需按设计稿粘路径。
 *
 * ⚠️ 内容全部是本项目自有的静态常量，不会有用户输入 ——
 * 这是 `WbIcon` 敢用 `v-html` 的前提。
 */
export const ICONS = {
  dashboard: '<path d="m3 10.5 9-7 9 7"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-5h4v5"/>',
  todo: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><path d="m8.5 12.2 2.4 2.4 4.8-5"/>',
  note: '<path d="M6 3.5h9.5L19 7v13.5H6Z"/><path d="M15 3.5V7h4"/><path d="M9 12h6.5M9 15.5h4.5"/>',
  tools:
    '<rect x="3.5" y="7.5" width="17" height="12.5" rx="3"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5"/><path d="M3.5 12.5h17"/>',
  ai: '<path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.5l-1.8-5.9L4.5 10.8 10.2 9Z"/><path d="M18.5 15.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9Z"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/>',
  palette:
    '<path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.4-3.4c-.9-.9-.3-2.6 1.1-2.6H18a4 4 0 0 0 4-4c0-4.4-4.5-8-10-8Z"/><circle cx="7.5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="15" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="17.5" cy="11" r="1" fill="currentColor" stroke="none"/>',
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/>',
  moon: '<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z"/>',
  bell: '<path d="M6 9.5a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5"/><path d="M10 19.5a2.2 2.2 0 0 0 4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  close: '<path d="M6 6 18 18M18 6 6 18"/>',
  check: '<path d="M4.5 12.5 9 17 19.5 6.5"/>',
  'chevron-left': '<path d="m14.5 5.5-6.5 6.5 6.5 6.5"/>',
  'chevron-right': '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
  'chevron-down': '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
  star: '<path d="m12 4 2.4 4.9 5.6.8-4 3.9.9 5.4-4.9-2.6-4.9 2.6.9-5.4-4-3.9 5.6-.8Z"/>',
  folder:
    '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4H10l2 2.5h5.5A2.5 2.5 0 0 1 20 9v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17Z"/>',
  braces:
    '<path d="M9.5 4.5c-1.4 0-2 .7-2 2.1v2.2c0 1.3-.6 2-1.9 2.2 1.3.2 1.9.9 1.9 2.2v2.2c0 1.4.6 2.1 2 2.1"/><path d="M14.5 4.5c1.4 0 2 .7 2 2.1v2.2c0 1.3.6 2 1.9 2.2-1.3.2-1.9.9-1.9 2.2v2.2c0 1.4-.6 2.1-2 2.1"/>',
  regex:
    '<circle cx="6.5" cy="16.8" r="1.7"/><path d="M12 6.5v9"/><path d="M8.1 9.2l7.8 4.6"/><path d="M15.9 9.2l-7.8 4.6"/>',
  repeat:
    '<path d="M4.5 9.5a4 4 0 0 1 4-4h7.5"/><path d="m13.5 3 2.5 2.5-2.5 2.5"/><path d="M19.5 14.5a4 4 0 0 1-4 4H8"/><path d="m10.5 21-2.5-2.5 2.5-2.5"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  hash: '<path d="M6.5 9.5h11M6 14.5h11M10.5 5.5 9 18.5M15.5 5.5 14 18.5"/>',
  type: '<path d="M5.5 7V5.5h13V7"/><path d="M12 5.5v13"/><path d="M9.5 18.5h5"/>',
  ruler:
    '<rect x="2.5" y="8.5" width="19" height="7" rx="1.5"/><path d="M7 8.5v2.5M11 8.5v2.5M15 8.5v2.5M19 8.5v2.5"/>',
  upload: '<path d="M12 20V7.5M7.5 12 12 7.5 16.5 12"/><path d="M5 4.5h14"/>',
  send: '<path d="M4.5 12 20 4.5l-5.5 15.5-3-6.5-7-1.5Z"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
  image:
    '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.6" cy="9.4" r="1.6"/><path d="m4.5 16.5 4.3-4.2 3.4 3.2 3-2.8 4.3 4"/>',
  code: '<path d="m9 7.5-4.5 4.5L9 16.5M15 7.5l4.5 4.5L15 16.5"/>',
  eye: '<path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  download: '<path d="M12 3.5V15M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 19.5h15"/>',
  trash:
    '<path d="M4 6.5h16M9.5 6V4.5h5V6M6.5 6.5 7.4 19a1.8 1.8 0 0 0 1.8 1.6h5.6a1.8 1.8 0 0 0 1.8-1.6l.9-12.5"/>',
  timer:
    '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10.5v3.2l2.2 1.4M9.5 3h5"/><path d="M12 3v3"/>',
  chart: '<path d="M4.5 19.5h15"/><path d="M7.5 19.5v-6M12 19.5V8.5M16.5 19.5v-9"/>',
  edit: '<path d="M4.5 19.5h4L19 9a2.1 2.1 0 0 0-3-3L5.5 16.5Z"/><path d="M14.5 6.5 17.5 9.5"/>',
  alert:
    '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><circle cx="12" cy="16.4" r="1" fill="currentColor" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11.2v5.3"/><circle cx="12" cy="7.8" r="1" fill="currentColor" stroke="none"/>',
  lock: '<rect x="4.5" y="10.2" width="15" height="9.3" rx="2.5"/><path d="M8 10.2V7.8a4 4 0 0 1 8 0v2.4"/><circle cx="12" cy="14.8" r="1.2" fill="currentColor" stroke="none"/>',
  logout:
    '<path d="M14.5 4.5h-8a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8"/><path d="M18.5 12H9.5M15.5 8.5 19 12l-3.5 3.5"/>',
  'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.2 12.3 2.6 2.6 5-5.4"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4.5V10h-5.5"/>',
  'x-circle': '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  grip: '<circle cx="9" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.4" fill="currentColor" stroke="none"/>',
  more: '<circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="5.5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
} as const;

/** 可用图标名（新增图标时这里会自动扩展） */
export type IconName = keyof typeof ICONS;

/** 全部图标名，供 `/dev/ui` 与文档列出 */
export const ICON_NAMES = Object.keys(ICONS) as IconName[];
