import { and, eq } from 'drizzle-orm';
import { getEnv } from '../config/env';
import { getDb } from '../db';
import { entityEmbeddings } from '../db/schema';
import { createEmbeddings, type ProviderConfig } from '../lib/ai/provider';
import * as noteRepo from '../repositories/note.repo';
import { getSettings } from './settings.service';

/**
 * 实体向量服务：embedding 的生成、存储与余弦检索。
 *
 * ## 为什么是 BLOB + JS 暴力余弦
 *
 * 见 docs/数据库设计.md §8.3：`sqlite-vec` 属原生扩展，与「无原生依赖」原则
 * 冲突并影响打包；个人规模（几千条 × 几百维）的暴力余弦在毫秒级，完全够用。
 *
 * ## 失败语义（重要）
 *
 * 向量是**检索的增强**，不是数据的一部分。因此：
 * - 生成失败只记日志，**绝不影响**笔记/记忆的主流程（fire-and-forget）；
 * - 未配置向量模型时整个语义侧静默关闭，检索回落纯关键词 ——
 *   「没配 embedding」必须是无感的，而不是到处报错。
 */

/** 支持向量化的实体类型 */
export type EmbeddableType = 'note' | 'memory';

/** 向量化前截断的正文长度（embedding 模型上下文有限，超长部分对语义贡献极小） */
const MAX_EMBED_TEXT_LENGTH = 8000;

/** 一次批量向量化的条数上限（当前逐条同步，此上限留给未来批量重建用） */
export const MAX_BATCH_TEXTS = 64;

/** 当前生效的向量配置：档案优先，回落 .env；未配置返回 null */
function resolveEmbeddingConfig(): { model: string; config: ProviderConfig } | null {
  const settings = getSettings();
  const activeId = settings['ai.activeProfileId'];
  const profile = settings['ai.profiles'].find((item) => item.id === activeId);

  // 档案配置了向量模型且 Key 可用 → 用档案（地址/Key 与对话共用，模型独立）
  if (profile && profile.apiKey.trim() !== '' && profile.embeddingModel.trim() !== '') {
    return {
      model: profile.embeddingModel.trim(),
      config: {
        provider: profile.provider,
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        model: profile.embeddingModel.trim(),
      },
    };
  }

  const env = getEnv();
  if (env.AI_EMBEDDING_MODEL.trim() === '' || env.AI_API_KEY.trim() === '') return null;
  return {
    model: env.AI_EMBEDDING_MODEL.trim(),
    config: {
      provider: env.AI_PROVIDER,
      baseUrl: env.AI_BASE_URL,
      apiKey: env.AI_API_KEY,
      model: env.AI_EMBEDDING_MODEL.trim(),
    },
  };
}

/** 是否配置了向量模型（供检索侧快速判断是否启用语义分支） */
export function isSemanticEnabled(): boolean {
  return resolveEmbeddingConfig() !== null;
}

/** Float32Array → BLOB（小端原样字节） */
function encodeVector(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

/** BLOB → Float32Array；长度与 dim 不符（脏数据）返回 null */
function decodeVector(blob: Buffer, dim: number): Float32Array | null {
  if (blob.byteLength !== dim * 4) return null;
  return new Float32Array(blob.buffer, blob.byteOffset, dim);
}

/**
 * 余弦相似度。向量已归一化的模型（多数 embedding 如此）下等价于点积，
 * 但这里不做假设 —— 归一化与否由上游决定，余弦对两者都正确。
 *
 * @param a 向量 a
 * @param b 向量 b
 * @returns 相似度，范围 [-1, 1]
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    // noUncheckedIndexedAccess 下索引访问是 number | undefined，越界按 0 处理
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normA += ai * ai;
    normB += bi * bi;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * 去抖窗口：同一实体窗口内的多次 sync 只保留最后一次。
 *
 * 笔记的**自动保存**会高频触发 updateNote（几秒一次），每次都调 embedding API
 * 既烧钱又无意义 —— 只有停止编辑后的最终内容才值得向量化。
 * 窗口内进程退出会丢一次向量，下次实体更新时自动补上，可接受。
 */
const SYNC_DEBOUNCE_MS = 10_000;

/** 待执行的 sync（key = entityType:entityId） */
const pendingSyncs = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * 同步一个实体的向量（upsert，带去抖）。
 *
 * **fire-and-forget**：内部自捕获全部错误并只记日志。调用方无需 await，
 * 也绝不应让向量失败传播到笔记/记忆的写入流程。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 * @param text 参与向量化的文本（标题 + 正文/内容）
 */
export function syncEntity(entityType: EmbeddableType, entityId: string, text: string): void {
  const key = `${entityType}:${entityId}`;
  const existing = pendingSyncs.get(key);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(() => {
    pendingSyncs.delete(key);
    void doSync(entityType, entityId, text);
  }, SYNC_DEBOUNCE_MS);

  // unref：不能让一个待执行的向量同步拖住进程退出
  timer.unref?.();
  pendingSyncs.set(key, timer);
}

/** 实际执行向量同步（由 syncEntity 去抖后调用） */
async function doSync(entityType: EmbeddableType, entityId: string, text: string): Promise<void> {
  try {
    const resolved = resolveEmbeddingConfig();
    if (!resolved) return;

    const [vector] = await createEmbeddings({
      texts: [text.slice(0, MAX_EMBED_TEXT_LENGTH)],
      model: resolved.model,
      config: resolved.config,
    });
    if (!vector || vector.length === 0) return;

    const now = Date.now();
    getDb()
      .insert(entityEmbeddings)
      .values({
        entityType,
        entityId,
        model: resolved.model,
        dim: vector.length,
        vector: encodeVector(vector),
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [entityEmbeddings.entityType, entityEmbeddings.entityId, entityEmbeddings.model],
        set: { dim: vector.length, vector: encodeVector(vector), updatedAt: now },
      })
      .run();
  } catch (error) {
    // 增强失败不是事故：记日志即可，下次实体更新时会自动重试
    console.warn(`[embedding] 同步 ${entityType}/${entityId} 向量失败：`, (error as Error).message);
  }
}

/**
 * 删除一个实体的全部向量（换过向量模型时可能有多行）。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 */
export function removeEntity(entityType: EmbeddableType, entityId: string): void {
  // 清掉去抖中的 sync：否则「删除 → 10 秒后 sync 落库」会留下孤儿向量
  const key = `${entityType}:${entityId}`;
  const pending = pendingSyncs.get(key);
  if (pending) {
    clearTimeout(pending);
    pendingSyncs.delete(key);
  }

  getDb()
    .delete(entityEmbeddings)
    .where(
      and(eq(entityEmbeddings.entityType, entityType), eq(entityEmbeddings.entityId, entityId)),
    )
    .run();
}

/** 语义检索命中 */
export interface SemanticHit {
  entityType: EmbeddableType;
  entityId: string;
  /** 余弦相似度，[-1, 1] */
  score: number;
}

/**
 * 按查询文本做语义检索（暴力余弦，取相似度最高的 topK 条）。
 *
 * @param query 查询文本
 * @param entityType 限定实体类型
 * @param topK 返回条数上限
 * @returns 命中列表；**未配置向量模型或查询向量化失败时返回 null**（调用方回落纯关键词）
 */
export async function searchSemantic(
  query: string,
  entityType: EmbeddableType,
  topK: number,
): Promise<SemanticHit[] | null> {
  const resolved = resolveEmbeddingConfig();
  if (!resolved) return null;

  let queryVector: Float32Array;
  try {
    const [vector] = await createEmbeddings({
      texts: [query.slice(0, MAX_EMBED_TEXT_LENGTH)],
      model: resolved.model,
      config: resolved.config,
    });
    if (!vector || vector.length === 0) return null;
    queryVector = vector;
  } catch (error) {
    // 查询侧向量化失败（网络抖动、限流）：语义侧降级而不是让检索整体失败
    console.warn('[embedding] 查询向量化失败，本次回落关键词检索：', (error as Error).message);
    return null;
  }

  const rows = getDb()
    .select()
    .from(entityEmbeddings)
    .where(
      and(eq(entityEmbeddings.entityType, entityType), eq(entityEmbeddings.model, resolved.model)),
    )
    .all();

  const hits: SemanticHit[] = [];
  for (const row of rows) {
    const vector = decodeVector(row.vector, row.dim);
    // 维度不符：换过 embedding 参数的历史脏数据，跳过而不是崩溃
    if (!vector || vector.length !== queryVector.length) continue;
    hits.push({ entityType, entityId: row.entityId, score: cosineSimilarity(queryVector, vector) });
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}

/* ==================== 混合检索（FTS + 语义，RRF 融合） ==================== */

/** RRF 常数：排名越靠前贡献越大，60 是论文推荐值，对个人规模同样合适 */
const RRF_K = 60;

/** 混合检索的一条结果（与工具的展示字段对齐） */
export interface HybridHit {
  id: string;
  title: string;
  excerpt?: string;
}

/** 混合检索结果 */
export interface HybridResult {
  hits: HybridHit[];
  /** 本次是否用上了语义分支（界面/日志可据此说明） */
  semanticUsed: boolean;
}

/**
 * 笔记的混合检索：关键词结果 + 语义结果按 RRF（Reciprocal Rank Fusion）融合。
 *
 * 为什么用 RRF 而不是分数加权：关键词得分（BM25/命中数）与余弦相似度
 * **量纲完全不同**，直接加权必然一边倒；RRF 只用排名，天然免疫量纲差异。
 *
 * 任一侧缺失（未配置向量模型 / 关键词无命中）时自动退化为另一侧，
 * 两侧都空返回空 —— 调用方不需要写任何分支。
 *
 * @param query 原始查询（语义侧用）
 * @param keywordHits 关键词侧的命中（已按相关度排序）
 * @param limit 返回条数上限
 * @returns 融合后的命中列表
 */
export async function hybridNoteSearch(
  query: string,
  keywordHits: HybridHit[],
  limit: number,
): Promise<HybridResult> {
  const semanticHits = await searchSemantic(query, 'note', limit * 2);

  if (!semanticHits || semanticHits.length === 0) {
    return { hits: keywordHits.slice(0, limit), semanticUsed: false };
  }
  if (keywordHits.length === 0) {
    // 纯语义命中：关键词侧没有标题信息，逐条补齐（topK 有限，个人规模可接受）
    const hits: HybridHit[] = [];
    for (const hit of semanticHits.slice(0, limit)) {
      const title = noteFindTitle(hit.entityId);
      if (title) hits.push({ id: hit.entityId, title });
    }
    return { hits, semanticUsed: true };
  }

  /** RRF 融合分：id → Σ 1/(K + rank) */
  const scores = new Map<string, number>();
  keywordHits.forEach((hit, index) => {
    scores.set(hit.id, (scores.get(hit.id) ?? 0) + 1 / (RRF_K + index + 1));
  });
  semanticHits.forEach((hit, index) => {
    scores.set(hit.entityId, (scores.get(hit.entityId) ?? 0) + 1 / (RRF_K + index + 1));
  });

  const mergedIds = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);

  // 关键词命中带摘要，语义-only 命中补标题
  const keywordById = new Map(keywordHits.map((hit) => [hit.id, hit]));
  const hits: HybridHit[] = [];
  for (const id of mergedIds) {
    const known = keywordById.get(id);
    if (known) {
      hits.push(known);
      continue;
    }
    const title = noteFindTitle(id);
    if (title) hits.push({ id, title });
  }

  return { hits, semanticUsed: true };
}

/**
 * 按 id 取笔记标题（语义-only 命中补标题用）。
 *
 * note.repo 只依赖 db 层，这里顶层导入不会形成循环依赖。
 *
 * @param id 笔记 id
 * @returns 标题（无标题用占位符）；不存在或已删除为 null
 */
function noteFindTitle(id: string): string | null {
  const row = noteRepo.findById(id);
  if (!row || row.deletedAt !== null) return null;
  return row.title || '（无标题）';
}
