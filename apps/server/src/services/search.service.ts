import { buildExcerpt, segmentForFts, toFtsMatchExpression, toPlainText } from '@workbench/core';
import {
  SEARCH_ENTITY_TYPES,
  type SearchEntityType,
  type SearchHit,
  type SearchQuery,
  type SearchResult,
} from '@workbench/shared';
import * as bookmarkRepo from '../repositories/bookmark.repo';
import * as fileRepo from '../repositories/file.repo';
import * as noteRepo from '../repositories/note.repo';
import * as searchRepo from '../repositories/search.repo';
import * as todoRepo from '../repositories/todo.repo';

/**
 * 全局搜索服务。
 *
 * 这是**唯一**写入 `search_index` 的地方 —— 集中在一处的好处是
 * 分词只可能有一种实现（`segmentForFts`）。散落到各业务 service 里写
 * 「顺手 index 一下」，迟早出现某处忘了切分，表现为「这条笔记搜不到」。
 *
 * 中文方案：写入与查询两侧都逐字切分，配合 unicode61 实现子串匹配。
 * 已实测 trigram 分词器对双字中文返回 0 条，故不采用（见 core/search/cjk.ts）。
 */

/** 摘要中关键词两侧保留的字符数 */
const EXCERPT_RADIUS = 40;

/**
 * 把实体写入索引。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 * @param title 原始标题（内部负责切分）
 * @param body 原始正文（内部负责切分）
 * @param updatedAt 实体更新时间
 */
export function indexEntity(
  entityType: SearchEntityType,
  entityId: string,
  title: string,
  body: string,
  updatedAt: number,
): void {
  searchRepo.upsert({
    entityType,
    entityId,
    // ⚠️ 切分后入库：FTS5 的 unicode61 不切中文，不切就搜不到
    title: segmentForFts(title),
    body: segmentForFts(body),
    updatedAt,
  });
}

/**
 * 从索引中移除实体（软删除时调用）。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 */
export function unindexEntity(entityType: SearchEntityType, entityId: string): void {
  searchRepo.remove(entityType, entityId);
}

/**
 * 解析查询里的类型限定。
 *
 * 非法值静默忽略而不是报错：前端的类型筛选来自 URL 或本地状态，
 * 出现陈旧值时退化为「不限类型」比整条搜索失败更合理。
 *
 * @param raw 逗号分隔的类型串
 * @returns 合法类型数组；无有效值时为空数组（表示不限）
 */
function parseTypes(raw: string | undefined): SearchEntityType[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item): item is SearchEntityType =>
      (SEARCH_ENTITY_TYPES as readonly string[]).includes(item),
    );
}

/**
 * 取实体的展示信息（标题 + 用于生成摘要的纯文本）。
 *
 * `search_index` 里存的是**已切分**文本，直接渲染会出现
 * 「液 态 玻 璃 设 计」这种字间带空格的标题，因此一律回源表取。
 *
 * @param hits FTS 命中
 * @param keyword 原始关键词（用于把摘要居中到命中处）
 * @returns 展示信息数组，顺序与入参一致
 */
function loadDisplayInfo(hits: searchRepo.FtsHit[], keyword: string): SearchHit[] {
  const noteIds = hits.filter((hit) => hit.entityType === 'note').map((hit) => hit.entityId);
  const todoIds = hits.filter((hit) => hit.entityType === 'todo').map((hit) => hit.entityId);
  const bookmarkIds = hits
    .filter((hit) => hit.entityType === 'bookmark')
    .map((hit) => hit.entityId);
  const fileIds = hits.filter((hit) => hit.entityType === 'file').map((hit) => hit.entityId);

  // 按类型批量取，避免每条命中都查一次库
  const noteMap = new Map(noteRepo.findManyByIds(noteIds).map((row) => [row.id, row]));
  const todoMap = new Map(todoRepo.findManyByIds(todoIds).map((row) => [row.id, row]));
  const bookmarkMap = new Map(bookmarkRepo.findManyByIds(bookmarkIds).map((row) => [row.id, row]));
  const fileMap = new Map(fileRepo.findManyByIds(fileIds).map((row) => [row.id, row]));

  const result: SearchHit[] = [];

  for (const hit of hits) {
    // 声明时不初始化：下面每个分支都会赋值，未命中的分支直接 continue，
    // 给初值只会产生无用赋值（并且掩盖「漏了某个类型」这类问题）
    let title: string;
    let plainText: string;

    if (hit.entityType === 'note') {
      const row = noteMap.get(hit.entityId);
      if (!row) continue; // 已删除的实体：索引尚未回收，跳过而不是返回空条目
      title = row.title || '未命名笔记';
      plainText = toPlainText(row.contentMd);
    } else if (hit.entityType === 'todo') {
      const row = todoMap.get(hit.entityId);
      if (!row) continue;
      title = row.title;
      plainText = row.description ?? '';
    } else if (hit.entityType === 'bookmark') {
      const row = bookmarkMap.get(hit.entityId);
      if (!row) continue;
      // 标题为空时用域名兜底：搜索结果的标题不能是空白
      title = row.title || row.domain;
      plainText = `${row.description} ${row.url}`;
    } else if (hit.entityType === 'file') {
      const row = fileMap.get(hit.entityId);
      if (!row) continue;
      title = row.name;
      plainText = row.ext ?? '';
    } else {
      continue;
    }

    result.push({
      type: hit.entityType,
      id: hit.entityId,
      title,
      excerpt: buildExcerpt(plainText, keyword, EXCERPT_RADIUS),
      updatedAt: hit.updatedAt,
      score: hit.score,
    });
  }

  return result;
}

/**
 * 执行全局搜索。
 *
 * @param query 已校验的查询参数
 * @returns 命中列表与耗时
 */
export function search(query: SearchQuery): SearchResult {
  const started = performance.now();

  const expression = toFtsMatchExpression(query.q);
  if (!expression) return { hits: [], tookMs: 0 };

  const types = parseTypes(query.types);
  const raw = searchRepo.queryFts(expression, types, query.limit);
  const hits = loadDisplayInfo(raw, query.q);

  return { hits, tookMs: Number((performance.now() - started).toFixed(2)) };
}

/**
 * 重建全部索引。
 *
 * 什么场景需要它：
 * - 首次升级到带搜索的版本时，把已有数据补进索引；
 * - 分词方案变更后重新生成索引；
 * - 排查「数据在但搜不到」时用来排除索引损坏。
 *
 * 做法是「清空 + 全量重写」：增量修补在排查场景下不可信，
 * 全量重建的结果是确定的。个人数据量下耗时在毫秒级。
 *
 * @returns 各类型的索引条目数
 */
export function reindexAll(): Record<string, number> {
  searchRepo.clearAll();

  for (const note of noteRepo.listAllForIndex()) {
    indexEntity('note', note.id, note.title, note.contentMd, note.updatedAt);
  }

  for (const todo of todoRepo.listAllForIndex()) {
    indexEntity('todo', todo.id, todo.title, todo.description ?? '', todo.updatedAt);
  }

  for (const bookmark of bookmarkRepo.listAllForIndex()) {
    // 域名也要进索引体：用户常按站点找收藏（搜「vuejs」）
    indexEntity(
      'bookmark',
      bookmark.id,
      bookmark.title,
      `${bookmark.description} ${bookmark.domain}`,
      bookmark.updatedAt,
    );
  }

  for (const file of fileRepo.listAllForIndex()) {
    // 扩展名也要进索引体：用户常按类型找文件（搜「png」）
    indexEntity('file', file.id, file.name, file.ext ?? '', file.updatedAt);
  }

  return {
    note: searchRepo.countIndexed('note'),
    todo: searchRepo.countIndexed('todo'),
    bookmark: searchRepo.countIndexed('bookmark'),
    file: searchRepo.countIndexed('file'),
  };
}
