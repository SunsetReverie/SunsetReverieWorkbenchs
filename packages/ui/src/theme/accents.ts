import {
  ACCENT_DESCRIPTORS,
  ACCENT_KEYS,
  type AccentDescriptor,
  type AccentKey,
} from '@workbench/shared';

export { ACCENT_DESCRIPTORS, ACCENT_KEYS, type AccentDescriptor, type AccentKey };

/**
 * 配色预览小圆点的 CSS 值。
 *
 * 刻意返回 `var(--wb-accent-dot)` 而不是色值字面量：
 * 具体颜色由 theme-var.less 按 data-accent 提供，色值只存在于那一个文件里
 * （这也是 stylelint token 纪律的要求）。
 */
export const ACCENT_DOT_CSS = 'var(--wb-accent-dot)';

/**
 * 校验一个字符串是否为合法配色 key。
 *
 * @param value 待校验的值（通常来自 localStorage 或 URL 参数）
 * @returns 合法则返回该 key，否则返回 null
 */
export function parseAccentKey(value: unknown): AccentKey | null {
  return typeof value === 'string' && (ACCENT_KEYS as readonly string[]).includes(value)
    ? (value as AccentKey)
    : null;
}
