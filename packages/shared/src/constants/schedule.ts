/**
 * 日程类型常量。
 *
 * 类型值、文案、标签色调与日历标记色在这里单一定义：
 * 契约用值列表校验，界面遍历同一列表生成选项，新增类型时漏补文案或颜色会直接编译报错。
 */

/** 日程类型 */
export const SCHEDULE_TYPES = [
  'work',
  'meeting',
  'personal',
  'reminder',
  'info',
  'important',
  'other',
] as const;
type ScheduleTypeKey = (typeof SCHEDULE_TYPES)[number];

/** 日程类型文案 */
export const SCHEDULE_TYPE_LABELS: Record<ScheduleTypeKey, string> = {
  work: '工作',
  meeting: '会议',
  personal: '个人',
  reminder: '提醒',
  info: '信息',
  important: '重要',
  other: '其他',
};

/** WbTag 的语义色调 */
export const SCHEDULE_TYPE_TONES: Record<
  ScheduleTypeKey,
  'blue' | 'purple' | 'green' | 'orange' | 'red' | 'default'
> = {
  work: 'blue',
  meeting: 'purple',
  personal: 'green',
  reminder: 'orange',
  info: 'blue',
  important: 'red',
  other: 'default',
};

/** 日历标记色（CSS 变量，避免业务层写裸色值） */
export const SCHEDULE_TYPE_COLORS: Record<ScheduleTypeKey, string> = {
  work: 'var(--wb-tone-blue)',
  meeting: 'var(--wb-tone-purple)',
  personal: 'var(--wb-tone-green)',
  reminder: 'var(--wb-tone-orange)',
  info: 'var(--wb-tone-blue)',
  important: 'var(--wb-tone-red)',
  other: 'var(--wb-color-text-3)',
};
