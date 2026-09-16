import { eq, sql } from 'drizzle-orm';
import type { SearchEntityType } from '@workbench/shared';
import { getDb } from '../db';
import { getDatabase } from '../db/client';
import { searchIndex } from '../db/schema';

/**
 * 搜索仓储。
 *
 * ⚠️ 本文件**混用了两套 API**，这是刻意的：
 * - `search_index` 是普通表 → 走 Drizzle，能享受类型推导；
 * - `search_fts` 是 **FTS5 虚拟表**，Drizzle 无法声明（它不是普通表），
 *   `MATCH` / `bm25()` 也不是标准 SQL 表达式 → 只能用原生 SQL。
 *
 * 与其硬套一层抽象，不如在这里显式区分并写清原因 —— FTS 查询本身就是
 * SQLite 特有语法，包一层反而更难读。
 */

/** 待写入索引的条目（title / body 必须**已逐字切分**） */
export interface IndexEntry {
  /** 实体类型 */
  entityType: SearchEntityType;
  /** 实体 id */
  entityId: string;
  /** 已切分的标题 */
  title: string;
  /** 已切分的正文 */
  body: string;
  /** 实体更新时间 */
  updatedAt: number;
}

/** FTS 命中（只含索引侧信息，展示信息由 service 回源表补齐） */
export interface FtsHit {
  /** 实体类型 */
  entityType: SearchEntityType;
  /** 实体 id */
  entityId: string;
  /** 实体更新时间 */
  updatedAt: number;
  /** 相关度（bm25 取负，越大越相关） */
  score: number;
}

/**
 * 写入 / 更新索引条目。
 *
 * 用 `(entity_type, entity_id)` 做 upsert：同一实体重复写入只更新不新增。
 * `search_fts` 由触发器同步（见迁移 20260916011006），这里不碰虚表。
 *
 * @param entry 索引条目（title / body 需已切分）
 */
export function upsert(entry: IndexEntry): void {
  getDb()
    .insert(searchIndex)
    .values(entry)
    .onConflictDoUpdate({
      target: [searchIndex.entityType, searchIndex.entityId],
      set: {
        title: entry.title,
        body: entry.body,
        updatedAt: entry.updatedAt,
      },
    })
    .run();
}

/**
 * 删除索引条目（软删除实体时同步调用）。
 *
 * FTS 侧的清理由触发器完成 —— 少了它，索引里会残留已删除的词条，
 * 表现为「搜到了点进去却说资源不存在」。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 */
export function remove(entityType: SearchEntityType, entityId: string): void {
  getDb()
    .delete(searchIndex)
    .where(sql`${searchIndex.entityType} = ${entityType} AND ${searchIndex.entityId} = ${entityId}`)
    .run();
}

/**
 * 清空索引（重建前调用）。
 *
 * 顺序要紧：**先删内容表**（触发器会顺带清理 FTS），
 * 若反过来先清 FTS，触发器随后又会按内容表把词条插回来。
 */
export function clearAll(): void {
  getDb().delete(searchIndex).run();
}

/**
 * 执行 FTS 检索。
 *
 * @param matchExpression 已构造好的 MATCH 表达式（见 core 的 toFtsMatchExpression）
 * @param types 限定的实体类型；空数组表示不限
 * @param limit 条数上限
 * @returns 命中列表（按相关度倒序）
 */
export function queryFts(
  matchExpression: string,
  types: readonly SearchEntityType[],
  limit: number,
): FtsHit[] {
  const typeFilter =
    types.length > 0 ? `AND si.entity_type IN (${types.map(() => '?').join(', ')})` : '';

  // bm25() 越小越相关，取负后越大越相关，便于前端/调试时理解
  const rows = getDatabase()
    .prepare(
      `SELECT si.entity_type  AS entityType,
              si.entity_id    AS entityId,
              si.updated_at   AS updatedAt,
              -bm25(search_fts) AS score
       FROM search_fts
       JOIN search_index si ON si.idx_id = search_fts.rowid
       WHERE search_fts MATCH ?
         ${typeFilter}
       ORDER BY bm25(search_fts)
       LIMIT ?`,
    )
    .all(matchExpression, ...types, limit) as unknown as FtsHit[];

  return rows.map((row) => ({
    entityType: row.entityType,
    entityId: row.entityId,
    updatedAt: Number(row.updatedAt),
    score: Number(row.score),
  }));
}

/**
 * 统计索引条目数（重建后核对用）。
 *
 * @param entityType 可选，限定类型
 * @returns 条目数
 */
export function countIndexed(entityType?: SearchEntityType): number {
  if (entityType) {
    const rows = getDb()
      .select({ value: sql<number>`COUNT(*)` })
      .from(searchIndex)
      .where(eq(searchIndex.entityType, entityType))
      .all();
    return Number(rows[0]?.value ?? 0);
  }

  const rows = getDb()
    .select({ value: sql<number>`COUNT(*)` })
    .from(searchIndex)
    .all();
  return Number(rows[0]?.value ?? 0);
}
