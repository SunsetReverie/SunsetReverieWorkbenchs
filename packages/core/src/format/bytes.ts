/**
 * 字节数格式化。
 *
 * 单独抽出来是因为它要在至少四处出现（文件列表、存储概览、
 * 上传结果、回收站提示），而「KB 还是 KiB」「保留几位小数」
 * 只要有一处写得不一致，界面上就会出现 1.0 MB 与 0.98 MB 并存的情况。
 */

/** 单位（1024 进制，与操作系统的显示习惯一致） */
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/**
 * 格式化字节数。
 *
 * @param bytes 字节数
 * @param precision 小数位数（仅在 KB 及以上生效）
 * @returns 形如 `24.6 MB` / `512 KB` / `0 B`
 *
 * @example
 * formatBytes(0);            // => '0 B'
 * formatBytes(1536);         // => '1.5 KB'
 * formatBytes(1024 * 1024);  // => '1 MB'   （整数不补 .0）
 */
export function formatBytes(bytes: number, precision = 1): string {
  // 负数与非法值当作 0：这类数字来自统计聚合，出问题时不该让界面显示 NaN
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';

  let value = bytes;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  // 字节单位本身不可能是小数
  if (unitIndex === 0) return `${Math.round(value)} B`;

  const rounded = Number(value.toFixed(precision));
  // 去掉无意义的 `.0`：`1 MB` 比 `1.0 MB` 干净
  return `${rounded} ${UNITS[unitIndex]}`;
}
