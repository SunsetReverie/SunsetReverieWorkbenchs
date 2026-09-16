import { z } from 'zod';

/**
 * 全局搜索契约（跨实体统一索引）。
 *
 * 设计见 docs/数据库设计.md §3：所有可搜索实体在写入时同步到
 * `search_index`，再由 FTS5 虚表提供检索。
 *
 * 中文方案是**应用层逐字切分 + unicode61**（见 packages/core/src/search/cjk.ts）。
 * 已实测：`trigram` 分词器对双字中文查询（「玻璃」「布局」）返回 0 条，
 * 而逐字切分方案对 2 字与 4 字查询都能命中 —— 中文双字词太常见，
 * 不能接受「搜不到」。
 */

/** 可搜索的实体类型 */
export const SEARCH_ENTITY_TYPES = ['note', 'todo', 'bookmark', 'file'] as const;

/** 实体类型枚举 */
export const SearchEntityType = z.enum(SEARCH_ENTITY_TYPES);
export type SearchEntityType = z.infer<typeof SearchEntityType>;

/** 搜索查询参数 */
export const SearchQuery = z.object({
  /** 关键词；空串由调用方拦截（没有关键词时不该做全文检索） */
  q: z.string().trim().min(1).max(200),
  /** 限定实体类型，逗号分隔；不传表示全部 */
  types: z.string().max(100).optional(),
  /** 返回条数上限 */
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

/** 单条搜索结果 */
export const SearchHit = z.object({
  /** 实体类型 */
  type: SearchEntityType,
  /** 实体 id（前端据此跳转） */
  id: z.string(),
  /** 展示标题 */
  title: z.string(),
  /** 命中的上下文摘要（关键词居中，带省略号） */
  excerpt: z.string(),
  /** 实体最后更新时间 */
  updatedAt: z.number().int(),
  /**
   * 相关度（BM25 的负值，越大越相关）。
   * 供调试与将来做排序微调；前端不必展示。
   */
  score: z.number(),
});
export type SearchHit = z.infer<typeof SearchHit>;

/** 搜索响应 */
export const SearchResult = z.object({
  /** 命中列表（已按相关度排序） */
  hits: z.array(SearchHit),
  /** 本次查询耗时（毫秒），用于确认「检索是即时的」 */
  tookMs: z.number().nonnegative(),
});
export type SearchResult = z.infer<typeof SearchResult>;
