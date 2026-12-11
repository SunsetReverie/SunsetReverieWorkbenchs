/**
 * 今日心情的展示常量。
 *
 * 这里只放「枚举 key → 文案/表情」的映射；Zod schema 在 contracts/mood.ts，
 * 两边通过 `MOOD_KEYS` 同源，新增心情档位时 `Record` 会强制补齐文案与表情。
 */

/** 心情档位（从积极到消极） */
export const MOOD_KEYS = ['great', 'good', 'okay', 'low', 'bad'] as const;

/** 心情档位 → 中文名 */
export const MOOD_LABELS: Record<(typeof MOOD_KEYS)[number], string> = {
  great: '很好',
  good: '不错',
  okay: '一般',
  low: '低落',
  bad: '很差',
};

/** 心情档位 → 表情 */
export const MOOD_EMOJIS: Record<(typeof MOOD_KEYS)[number], string> = {
  great: '😄',
  good: '🙂',
  okay: '😐',
  low: '😔',
  bad: '😣',
};
