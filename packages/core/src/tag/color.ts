/**
 * 标签颜色的分配规则。
 *
 * ## 为什么是「按名称哈希」而不是「真随机」
 *
 * 标签色是给用户的**空间记忆**用的：「设计」永远是蓝的、「灵感」永远是粉的，
 * 扫一眼列表就能靠颜色认出标签。真随机做不到这一点 —— 每次刷新都变色，
 * 颜色反而成了噪音。按名称哈希 = 稳定的伪随机：
 * 同名永远同色，不同名尽量散开。
 *
 * ## 分配时机（两层，走同一个哈希）
 *
 * - 服务端 `createTag` 未传色时调用 `pickTagColor` **落库**；
 * - 展示层对**存量无色标签**（本功能上线前创建的）用 `resolveTagColor` 兜底。
 *
 * 这样无论标签从哪个入口创建、数据新旧，同一份标签在任何界面颜色一致。
 */

import { TAG_COLORS, type TagColor } from '@workbench/shared';
import { normalizeTagName } from './picker';

/** 参与取色的最小标签形状 */
export interface TagColorLike {
  name: string;
  /**
   * 显式指定的颜色；null 表示从未分配过。
   *
   * 刻意收成 string：统计接口返回的就是宽松类型（见 stores/todos.ts
   * 的 tagMap 注释），非法值在这里兜底成哈希色，而不是让每个调用方各自 cast。
   */
  color: string | null;
}

/**
 * FNV-1a 32 位哈希。
 *
 * 选它而不是更花哨的哈希：实现只有几行、雪崩效应够用
 * （中文名差一个字结果就完全不同）、零依赖。
 */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    // FNV 素数 16777619；Math.imul 保持 32 位精度（普通乘法会丢高位）
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * 按名称取一个稳定色。
 *
 * 用归一化名称（trim + 小写）参与哈希，与标签匹配的口径一致：
 * 「Work」和「work」这对近重复标签也会拿到同一颜色。
 *
 * @param name 标签名
 * @returns 预置色板（TAG_COLORS）中的一种
 */
export function pickTagColor(name: string): TagColor {
  // 取模结果必然落在 [0, TAG_COLORS.length)，元素必然存在；
  // noUncheckedIndexedAccess 让 TS 看不出这一点
  return TAG_COLORS[fnv1a(normalizeTagName(name)) % TAG_COLORS.length] as TagColor;
}

/**
 * 标签的展示色：显式指定优先，否则按名称哈希兜底。
 *
 * 显式色必须是合法枚举值才采用 —— 非法值（旧数据、手工改库）走哈希兜底，
 * 避免把未知色传给 WbTag 渲染出没有样式的 tone。
 *
 * @param tag 标签（至少有名称与颜色）
 * @returns 展示用色
 */
export function resolveTagColor(tag: TagColorLike): TagColor {
  // 直接对元组 find：命中时保留字面量类型，未命中（含非法值）走哈希兜底
  const explicit = TAG_COLORS.find((color) => color === tag.color);
  return explicit ?? pickTagColor(tag.name);
}
