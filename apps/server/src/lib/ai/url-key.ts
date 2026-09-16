import { createHash } from 'node:crypto';
import { normalizeUrl } from '@workbench/core';

/**
 * 网页地址的**作用域键**：批准记忆与正文缓存共用同一个键。
 *
 * ## 为什么必须是「确切地址」而不是「域名」
 *
 * 这是整个联网读取里最容易做错、而且做错了看不出来的一处。
 * 按域名记的话，任何站点的**开放重定向**（`/redirect?to=…`）或
 * **把查询参数回显出来**的页面都会变成一条永久的外泄出口 ——
 * 而外泄只看请求有没有发出去，根本不看响应内容。
 * 完整推理见 docs/AI模块威胁模型.md §3.2。
 *
 * ## 为什么单独一个文件
 *
 * 它被两处用到（`ai-tool.service` 的批准记忆、`web.service` 的正文缓存），
 * 而 `web.service` 又通过 `lib/ai/tools` 间接被 `ai-tool.service` 引用 ——
 * 放在任一方都会形成循环依赖。键的口径只此一份，
 * 顺带也保证了「批准」与「缓存」的作用域永远一致。
 */

/**
 * 计算地址的作用域键。
 *
 * 用哈希是因为唯一索引要建在定长列上（地址最长可达 2000 字符）。
 *
 * @param url 规范化后的地址
 * @returns 十六进制 sha256
 */
export function urlScopeKey(url: string): string {
  return createHash('sha256').update(url).digest('hex');
}

/**
 * 规范化地址并给出作用域键。
 *
 * ⚠️ 只用**纯函数**规范化，不做任何网络操作 ——
 * 缓存命中时连一次 DNS 查询都不该发生，否则「命中缓存」就没有省下什么。
 *
 * @param rawUrl 用户/模型给的原始地址
 * @returns 规范化结果；地址非法时为 null
 */
export function scopeKeyOf(rawUrl: string): { url: string; key: string } | null {
  const parsed = normalizeUrl(rawUrl);
  if (!parsed.ok) return null;

  return { url: parsed.value.url, key: urlScopeKey(parsed.value.url) };
}
