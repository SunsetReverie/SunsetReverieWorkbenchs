/**
 * 密码管理器的展示常量。
 *
 * 这里只放「分类 key → 文案 / 标签色调」的映射；Zod schema 在 contracts/password.ts，
 * 两边通过 `PASSWORD_CATEGORIES` 同源。新增分类时 `Record` 会强制补齐文案与颜色，
 * 不会出现「下拉框能选、列表却显示 undefined」这类问题。
 */

/** 密码分类 */
export const PASSWORD_CATEGORIES = ['website', 'app', 'email', 'finance', 'work', 'other'] as const;

/** 密码分类 → 中文名 */
export const PASSWORD_CATEGORY_LABELS: Record<(typeof PASSWORD_CATEGORIES)[number], string> = {
  website: '网站',
  app: '应用',
  email: '邮箱',
  finance: '金融',
  work: '工作',
  other: '其他',
};

/** WbTag 的语义色调 */
export const PASSWORD_CATEGORY_TONES: Record<
  (typeof PASSWORD_CATEGORIES)[number],
  'blue' | 'purple' | 'green' | 'orange' | 'red' | 'default'
> = {
  website: 'blue',
  app: 'purple',
  email: 'green',
  finance: 'orange',
  work: 'red',
  other: 'default',
};
