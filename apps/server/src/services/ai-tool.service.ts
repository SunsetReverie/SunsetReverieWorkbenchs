import { ERROR_CODES, type ToolCall, type ToolInvocation } from '@workbench/shared';
import { urlScopeKey } from '../lib/ai/url-key';
import { AppError } from '../lib/errors';
import { ulid } from '../lib/ulid';
import {
  findToolIncludingGated,
  isWriteTool,
  validateToolArguments,
  type ToolDefinition,
  type ToolOutcome,
} from '../lib/ai/tools';
import * as aiRepo from '../repositories/ai.repo';
import * as bookmarkService from './bookmark.service';
import * as noteService from './note.service';
import * as todoService from './todo.service';

/**
 * 工具调用的编排与执行。
 *
 * ## 这一段就是「唯一真正可靠的那道防线」
 *
 * 威胁模型 §2 把「写操作强制二次确认」列为三道防线里最可靠的一道，
 * 因为它的价值不依赖于「模型是否被骗」——即便模型被完全攻陷，
 * 它能做到的最坏结果也只是**提议了一个用户会看到的操作**。
 *
 * 因此本文件的核心不是「怎么执行工具」，而是**状态机**：
 *
 * ```
 *                       ┌─── 用户确认 ──→ confirmed ──执行──→ executed ──→ undone
 * 模型提议 ──→ pending ─┤                                   └──失败──→ failed
 *                       └─── 用户拒绝 ──→ rejected
 * ```
 *
 * ## 三条必须守住的规则
 *
 * 1. **`pending` 只能由用户的操作离开**。没有任何代码路径能让模型自己
 *    把一条 `pending` 变成 `confirmed`。这也是为什么 `executeTool`
 *    在这里是私有的：它只被 `confirmInvocation` 调用。
 * 2. **状态迁移用数据库做 CAS**（`UPDATE ... WHERE status = 'pending'`），
 *    而不是「先读、判断、再写」。后者在两次快速点击下会执行两次 ——
 *    对「创建一条待办」是重复创建，对「删除」就是灾难。
 * 3. **确认的是「库里存的那份参数」，不是前端回传的参数**。
 *    确认接口只接受一个 id。否则前端（或任何能调接口的东西）
 *    可以在用户看过摘要之后把参数换掉 —— 经典的 TOCTOU。
 */

/**
 * 单轮对话内最多让模型调用几轮工具。
 *
 * 超过就结束生成并如实告知。不设上限的话，一个「每次调用都失败、
 * 每次都重试」的模型会让这个请求永远不返回，同时一直在计费。
 */
export const MAX_TOOL_ROUNDS = 5;

/** 单轮内最多接受几个工具调用（防止一次返回 50 个把界面撑爆） */
export const MAX_TOOL_CALLS_PER_ROUND = 8;

/* ==================== 工具结果的落库 ==================== */

/**
 * 写入一条 `role='tool'` 消息（工具执行结果回灌给模型用）。
 *
 * ⚠️ **每一个** assistant 的 `tool_call` 都必须有一条对应的 tool 消息。
 * OpenAI 协议的硬约束：assistant 带 `tool_calls` 时，紧随其后的消息
 * 必须为每个 `tool_call_id` 各提供一条 tool 消息，否则整个请求以 400 失败
 * （文案是「tool_calls must be followed by tool messages」，
 * 与真正的原因毫不相干，极难排查）。
 *
 * @param sessionId 会话 id
 * @param messageId 所属的 assistant 消息 id
 * @param toolCallId 模型给的调用 id
 * @param content 回灌内容
 */
function insertToolResult(sessionId: string, toolCallId: string, content: string): void {
  aiRepo.insertMessage({
    id: ulid(),
    sessionId,
    role: 'tool',
    content,
    reasoning: null,
    status: 'ok',
    toolCalls: null,
    toolCallId,
    promptTokens: null,
    completionTokens: null,
    createdAt: Date.now(),
  });
}

/**
 * 为一次工具调用补一条结果消息（导出给编排层用）。
 *
 * ⚠️ 编排层**必须**在每一条分支上都调用它。协议要求每个 `tool_call`
 * 都有对应的 tool 消息，漏掉任何一条（比如「模型编了个不存在的工具名」
 * 这种看起来无害的分支）都会让**下一轮**请求以 400 失败 ——
 * 而那时用户看到的只是「AI 服务暂时不可用」，与真实原因毫无关系。
 *
 * @param sessionId 会话 id
 * @param toolCallId 调用 id
 * @param content 结果内容
 */
export function recordToolResult(sessionId: string, toolCallId: string, content: string): void {
  insertToolResult(sessionId, toolCallId, content);
}

/* ==================== 悬空调用的收尾 ==================== */

/**
 * 收尾「提了但从未被处理」的工具调用。
 *
 * ## 为什么必须有这一步
 *
 * 写工具产生 `pending` 后本轮就结束了，等待用户确认。而用户完全可能
 * 直接忽略它、继续发下一条消息。此时对话历史里就留下了
 * **assistant(tool_calls) 后面紧跟 user** 的形状 —— 上游会直接 400。
 *
 * 症状非常难查：用户看到的是「AI 服务暂时不可用」，
 * 而真实原因是他两天前忽略了一个确认框。
 *
 * 因此每次开始新一轮生成前，先把没有结果的调用**如实作废**：
 * 补一条 tool 消息说明「用户未处理，已作废」，让历史形状合法。
 * 「作废」而不是「当作确认」—— 默认拒绝才是安全的方向。
 *
 * @param sessionId 会话 id
 * @returns 作废的调用数
 */
export function resolveDanglingToolCalls(sessionId: string): number {
  const rows = aiRepo.listMessages(sessionId);

  /** 已有结果的调用 id */
  const answered = new Set(
    rows
      .filter((row) => row.role === 'tool' && row.toolCallId)
      .map((row) => row.toolCallId as string),
  );

  let resolved = 0;

  for (const row of rows) {
    if (row.role !== 'assistant' || !row.toolCalls) continue;

    let calls: ToolCall[];
    try {
      calls = JSON.parse(row.toolCalls) as ToolCall[];
    } catch {
      continue;
    }

    for (const call of calls) {
      if (!call.id || answered.has(call.id)) continue;

      insertToolResult(sessionId, call.id, '用户没有处理这个操作，已作废。如需继续，请重新提议。');
      answered.add(call.id);
      resolved += 1;
    }

    // 对应的 pending 记录也要跟着落地，否则待确认列表里会挂着一堆
    // 永远不会被处理的项
    for (const invocation of aiRepo.listInvocationsByMessages([row.id]).get(row.id) ?? []) {
      if (invocation.status === 'pending') {
        aiRepo.updateInvocation(invocation.id, {
          status: 'rejected',
          result: JSON.stringify({ reason: '用户未处理，已随新消息作废' }),
          resolvedAt: Date.now(),
        });
      }
    }
  }

  return resolved;
}

/* ==================== 已批准地址的记忆 ==================== */

/**
 * 批准的有效期（毫秒）。
 *
 * 它只是个**兜底清理**用的上限：真正的边界是「同一个会话」——
 * 收益（模型对自己的追问重读同一页）几乎都发生在会话内，
 * 而会话天然有边界。
 */
const APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 这个地址在本会话里是否已被用户批准过。
 *
 * @param sessionId 会话 id
 * @param url 规范化后的地址
 * @returns 已批准返回 true
 */
export function isUrlApproved(sessionId: string, url: string): boolean {
  return aiRepo.hasWebApproval(sessionId, urlScopeKey(url), Date.now());
}

/**
 * 记住「用户批准读取这个地址」。
 *
 * @param sessionId 会话 id
 * @param url 规范化后的地址
 */
export function rememberUrlApproval(sessionId: string, url: string): void {
  const now = Date.now();

  // 顺手清理过期记录：单用户应用不值得为它起一个定时任务
  aiRepo.deleteExpiredWebApprovals(now);

  aiRepo.upsertWebApproval({
    id: ulid(),
    url,
    urlHash: urlScopeKey(url),
    sessionId,
    approvedAt: now,
    expiresAt: now + APPROVAL_TTL_MS,
  });
}

/**
 * 列出已批准的地址（供设置页展示与撤销）。
 *
 * @param sessionId 限定会话；不传表示全部
 * @returns 记录列表
 */
export function listApprovedUrls(sessionId?: string): Array<{
  id: string;
  url: string;
  approvedAt: number;
  expiresAt: number;
}> {
  return aiRepo.listWebApprovals(sessionId).map((row) => ({
    id: row.id,
    url: row.url,
    approvedAt: row.approvedAt,
    expiresAt: row.expiresAt,
  }));
}

/**
 * 撤销一条批准。
 *
 * 撤销之后，同一个地址会重新开始询问 —— 这是用户「收回授权」的唯一入口，
 * 因此它必须有：一个只能给不能收的授权不是授权。
 *
 * @param id 记录 id
 * @throws AppError(NOT_FOUND) 记录不存在
 */
export function forgetUrlApproval(id: string): void {
  // 先把记录读出来：撤销时要拿它的地址去清缓存
  const row = aiRepo.findWebApprovalById(id);
  if (!row) {
    throw new AppError(ERROR_CODES.NOT_FOUND, '该授权不存在或已被移除');
  }

  aiRepo.deleteWebApproval(id);

  /*
   * 一并清掉这个地址的正文缓存。
   *
   * 「撤销」的语义是**忘掉关于这个地址的一切**。留着正文等着被下次复用，
   * 会让这个语义变得含糊 —— 而且更实际的问题是：
   * 用户撤销之后重新批准同一个地址时，会拿到一份他没意识到还留着的旧内容。
   */
  aiRepo.deleteWebPageCache(row.sessionId, row.urlHash);
}

/* ==================== 提议（模型请求调用） ==================== */

/**
 * 模型给出的原始调用。
 *
 * ⚠️ `arguments` 是**未解析的 JSON 字符串**，不是对象 —— 这一点与共享契约里的
 * `ToolCall`（`arguments` 是已解析对象）不同。契约那份面向界面与数据库，
 * 这份面向「刚从上游流里拼出来的原始数据」。
 *
 * 不在这里做 `JSON.parse` 是刻意的：解析是**校验的一环**，
 * 而它必须由 `validateToolArguments` 统一负责（体积 → JSON → Zod 三层）。
 * 在这里顺手解析一次，就等于绕过了体积上限那道检查。
 */
export interface RawToolCall {
  id: string;
  name: string;
  arguments: string;
}

/**
 * 界面上的工具调用卡片数据。
 *
 * 读与写共用一种卡片形状：用户看到的都是「AI 做了什么 / 打算做什么」，
 * 差别只在写操作多了确认按钮。分成两种形状会让界面与事件处理都要写两遍。
 */
export interface ToolCallEvent {
  /** 卡片标识（写操作是记录 id，只读操作派生自上游调用 id） */
  id: string;
  /** 读 / 写 */
  kind: 'read' | 'write';
  name: string;
  /** 已校验的参数 */
  arguments: Record<string, unknown>;
  /** 影响范围 / 结果摘要 */
  summary: string;
  /** 是否需要用户确认 */
  requiresConfirm: boolean;
  /**
   * 是否因为「本会话已批准过这个确切地址」而**跳过了询问**。
   *
   * 界面据此如实说明原因：静默跳过确认会让人以为工具自己就跑了。
   */
  remembered?: boolean;
}

/**
 * 一次工具提议的处理结果。
 *
 * ## 为什么要回传 `toolCallId`
 *
 * 历史上游的 `assistant.tool_calls[].id` 必须与随后 `tool` 消息的
 * `tool_call_id` **逐个对上**，否则请求以 400 失败。
 *
 * 而写操作的确认是**异步**的（用户可能几小时后才点），届时我们只有
 * `invocationId`。因此这里统一把「存进历史的调用 id」定成一个我们
 * 自己能推出来的值（`call_<invocationId>`），而不是沿用模型随手给的 id ——
 * 否则确认流程拼不出与历史匹配的那个 id，症状是「确认之后整段对话
 * 再也发不出消息，只报 400」。
 */
export interface ProposalResult {
  /** 记入对话历史的调用 id（后续 tool 消息必须用它） */
  toolCallId: string;
  /** 是否需要用户确认（写操作，或需逐次批准的读取） */
  requiresConfirm: boolean;
  /** 直接执行得到的回灌内容（读工具） */
  content?: string;
  /**
   * 界面要展示的卡片。
   *
   * 写工具在**提议时**推（`requiresConfirm` 恒为 true，界面据此显示确认按钮）；
   * 只读工具在**开始时**推（`kind: 'read'`，界面只显示一条可查的记录）。
   *
   * 写操作的 `requiresConfirm` 显式带上而不是靠 `kind` 推：
   * 它是共享契约要求的字段，缺了的话前端拿到的事件与契约对不上
   * （`undefined` 在 `v-if` 里是假值，卡片会静默地不显示确认按钮，
   * 用户就永远没法确认）。
   */
  event?: ToolCallEvent;
}

/** 只读工具在界面上的卡片标识：上游调用 id 在一次对话内唯一，够用 */
function readCardId(call: RawToolCall): string {
  return `read_${call.id}`;
}

/**
 * 只读工具的执行回调。
 *
 * 存在的理由：读工具在服务端直接执行，用户**看不到任何过程** ——
 * 一次网页读取可能耗时数秒（还有 8 秒超时），界面上却什么也不动；
 * 读完之后用户也不知道模型读了哪个网址，于是无法判断答案的出处。
 * 这两个回调让界面能显示「正在读取 → 已读取《标题》」，
 * 顺带把来源摊开给用户看。
 */
export interface ProposeHooks {
  /** 只读工具开始执行 */
  onReadStart?: (card: ToolCallEvent) => void;
  /**
   * 只读工具执行结束（成功或失败都调，summary 为结论）。
   *
   * `cached` 只有在这时才可能为真 —— 是否命中缓存是执行之后才知道的事实。
   */
  onReadDone?: (id: string, ok: boolean, summary: string, cached: boolean) => void;
}

/**
 * 处理模型的一次工具调用提议。
 *
 * 读工具**立即执行**并把结果交回；写工具只落一条 `pending`，
 * 等用户决定。这个分叉就是「写操作永不由模型直接落库」的落点。
 *
 * @param tool 工具定义
 * @param call 模型的调用（含原始参数串）
 * @param messageId 所属 assistant 消息 id（写操作的记录要挂在它下面）
 * @param sessionId 会话 id
 * @returns 处理结果
 */
export async function proposeToolCall(
  tool: ToolDefinition,
  call: RawToolCall,
  messageId: string,
  sessionId: string,
  hooks: ProposeHooks = {},
): Promise<ProposalResult> {
  /*
   * 参数校验对读写工具是同一套。但**失败后的处理不同**：
   * - 读工具：把修正提示回灌给模型，让它自己改对（不打扰用户）；
   * - 写工具：同样回灌，但**不落 pending**（见下）。
   */
  let args: unknown;
  try {
    args = validateToolArguments(tool, call.arguments);
  } catch (error) {
    const hint =
      error instanceof Error && 'hint' in error
        ? `${(error as { hint: string }).hint}`
        : '请检查参数格式后重试。';

    // 参数不合法的写工具**不进入确认流程**：让用户对着一个
    // 注定执行失败的卡片点「确认」毫无意义，直接让模型改对更好
    const content = `调用 ${tool.name} 失败：${
      error instanceof Error ? error.message : '参数错误'
    }。${hint}`;

    // 每个 tool_call 都必须有一条 tool 消息，否则下一轮请求上游会 400
    insertToolResult(sessionId, call.id, content);
    return { toolCallId: call.id, requiresConfirm: false, content };
  }

  /*
   * 写操作，或「必须由用户点头」的操作（如读取网页）：
   * 一律只落一条 pending，等用户决定。
   *
   * 这两类的**状态机完全相同**（pending → confirmed/rejected → executed/failed），
   * 差别只在语义：写操作改数据、可撤销；批准类操作动的是「对外的一次请求」、
   * 没有可撤销的东西。共用一套状态机而不是各写一套，是为了避免
   * 「两套里有一套漏了 CAS」这种事 —— 上一轮已经吃过一次这个亏。
   */
  /*
   * 需批准的工具先看「本会话是否已经批准过**这个确切地址**」。
   *
   * 命中的话直接执行，不再打扰用户 —— 被记住的是「同样的这次请求」，
   * 而不是「这个站点」，因此外泄网址（必然携带数据）仍然会走到询问那一步。
   */
  const approvalTarget = tool.needsApproval === true ? tool.approvalTarget?.(args) : undefined;
  const alreadyApproved =
    approvalTarget !== undefined &&
    approvalTarget !== '' &&
    isUrlApproved(sessionId, approvalTarget);

  if (!alreadyApproved && (tool.write || tool.needsApproval === true)) {
    const invocationId = ulid();
    aiRepo.insertInvocation({
      id: invocationId,
      messageId,
      toolName: tool.name,
      // ⚠️ 存**已校验并填过默认值**的参数，而不是模型给的原始串。
      // 后续确认时执行的就是这一份 —— 摘要与执行因此必然一致
      arguments: JSON.stringify(args),
      status: 'pending',
      result: null,
      undoPayload: null,
      createdAt: Date.now(),
      resolvedAt: null,
    });

    return {
      toolCallId: `call_${invocationId}`,
      requiresConfirm: true,
      event: {
        id: invocationId,
        // 写 vs 需批准：界面据此决定按钮文案（「确认执行」还是「允许读取」）
        kind: tool.write ? 'write' : 'read',
        name: tool.name,
        arguments: args as Record<string, unknown>,
        // 用**已校验的参数**生成摘要，与 execute 拿到的完全一致
        summary: tool.describe(args),
        requiresConfirm: true,
      },
    };
  }

  /*
   * 读工具：直接执行。失败也只回灌，不让整轮生成失败 ——
   * 「查不到」「打不开」是模型该知道的信息，不是系统的故障。
   *
   * ⚠️ 这里必须 `await`：读工具里有**异步**的（读取网页要发请求）。
   * 调用链上每一层都要 await —— 任何一层漏掉，
   * 错误就会变成 unhandled rejection，而不是给模型的回灌。
   */
  const id = readCardId(call);

  // 先推一张「进行中」的卡片：读取网页可能耗时数秒，
  // 不给反馈会让人以为界面卡住了
  hooks.onReadStart?.({
    id,
    kind: 'read',
    name: tool.name,
    arguments: args as Record<string, unknown>,
    summary: tool.describe(args),
    requiresConfirm: false,
    // 如实告知「这次没有问你」以及为什么 —— 静默跳过确认
    // 会让人觉得「它怎么自己就去了」
    remembered: alreadyApproved,
  });

  let content: string;
  let summary: string;
  let ok = true;
  let cameFromCache = false;

  try {
    const outcome = await tool.execute(args, { sessionId });
    content = outcome.content;
    // 缓存命中时也要如实告知（卡片上是「来自缓存」而不是「已重新读取」）
    cameFromCache = outcome.fromCache === true;
    // 结果摘要（如「已读取《标题》（域名）」）优先：它比入参描述更有信息量
    summary = outcome.summary;
  } catch (error) {
    // 抓取类的失败会把「地址不被允许」「超时」这类原因带出来，
    // 这些恰好是模型应该知道并且可以据此调整的（比如换个地址或如实告知）
    ok = false;
    summary = error instanceof AppError ? error.message : '执行失败';
    content = `${tool.name} 执行失败：${summary}`;
  }

  hooks.onReadDone?.(id, ok, summary, cameFromCache);

  insertToolResult(sessionId, call.id, content);
  return {
    toolCallId: call.id,
    requiresConfirm: false,
    content,
    event: {
      id,
      kind: 'read',
      name: tool.name,
      arguments: args as Record<string, unknown>,
      summary,
      requiresConfirm: false,
      remembered: alreadyApproved,
    },
  };
}

/* ==================== 确认 / 拒绝 ==================== */

/**
 * 执行工具。
 *
 * 返回结果而不是抛错：调用方要把失败原因回灌给模型，
 * 抛出来会被当成「整个请求失败」处理，那是两回事。
 *
 * @param tool 工具定义
 * @param args 已校验的参数
 * @returns 执行结果或失败原因
 */
async function executeTool(
  tool: ToolDefinition,
  args: unknown,
  sessionId: string,
): Promise<{ outcome: ToolOutcome } | { error: string }> {
  try {
    return { outcome: await tool.execute(args, { sessionId }) };
  } catch (error) {
    return {
      error: error instanceof AppError ? error.message : '执行失败（本地数据访问出错）',
    };
  }
}

/**
 * 用户对一次写操作的决定。
 *
 * @param invocationId 工具调用记录 id
 * @param approve 是否批准
 * @returns 会话 id（调用方据此继续生成）与结果说明
 * @throws AppError(NOT_FOUND) 记录不存在
 * @throws AppError(CONFLICT) 记录已被处理过（重复点击 / 并发）
 */
export async function confirmInvocation(
  invocationId: string,
  approve: boolean,
): Promise<{
  sessionId: string;
  toolCallId: string;
  summary: string;
  ok: boolean;
  /** 是否提供撤销入口（只有改数据的操作才有东西可撤） */
  undoable: boolean;
}> {
  const invocation = aiRepo.findInvocationById(invocationId);
  if (!invocation) throw new AppError(ERROR_CODES.NOT_FOUND, '工具调用记录不存在');

  const sessionId = aiRepo.findMessageById(invocation.messageId)?.sessionId ?? '';
  if (!sessionId) throw new AppError(ERROR_CODES.NOT_FOUND, '工具调用所属的消息已不存在');

  /*
   * CAS：只有仍处于 `pending` 的记录能被处理。
   *
   * 用 `UPDATE ... WHERE status='pending'` 而不是「读出来判断再写」——
   * 后者在两次快速点击（或两个标签页）下会通过两次判断，
   * 于是工具被执行两次。对「创建待办」是重复数据，对「追加内容」是内容翻倍。
   */
  const nextStatus = approve ? 'confirmed' : 'rejected';
  const moved = aiRepo.updateInvocationIfStatus(invocationId, 'pending', {
    status: nextStatus,
    resolvedAt: Date.now(),
  });

  if (!moved) {
    throw new AppError(ERROR_CODES.CONFLICT, '这个操作已经处理过了');
  }

  // 调用 id 用记录 id：它与模型给的 call id 一一对应，且不依赖模型是否给了 id
  const toolCallId = `call_${invocationId}`;

  if (!approve) {
    aiRepo.updateInvocation(invocationId, {
      result: JSON.stringify({ rejected: true }),
    });
    insertToolResult(
      sessionId,
      toolCallId,
      '用户拒绝了这个操作，它没有被执行。不要再次提议同一个操作；如果确实有必要，先说明理由并询问用户。',
    );
    return { sessionId, toolCallId, summary: '已取消该操作', ok: false, undoable: false };
  }

  /*
   * ⚠️ 用**忽略门控**的查找。
   *
   * 走到这里说明记录已落库、用户已点确认，属于「执行已批准的调用」。
   * 门控管的是「能不能被提议」，不该让一个用户已经批准的操作
   * 因为调用方没传门控参数而变成「工具不可用」。
   */
  const tool = findToolIncludingGated(invocation.toolName);
  if (!tool) {
    // 记录里的工具名找不到了（例如版本回滚后工具被移除）。
    // 报「执行失败」并让模型知道，而不是留下一条永远 pending 的记录
    aiRepo.updateInvocation(invocationId, {
      status: 'failed',
      result: JSON.stringify({ error: '工具已不存在' }),
    });
    insertToolResult(sessionId, toolCallId, '操作失败：该工具不可用。');
    return { sessionId, toolCallId, summary: '工具不可用', ok: false, undoable: false };
  }

  const args = JSON.parse(invocation.arguments) as unknown;
  const result = await executeTool(tool, args, sessionId);

  if ('error' in result) {
    aiRepo.updateInvocation(invocationId, {
      status: 'failed',
      result: JSON.stringify({ error: result.error }),
    });
    insertToolResult(
      sessionId,
      toolCallId,
      `操作失败：${result.error}。请把失败原因如实告诉用户，不要假装成功。`,
    );
    return { sessionId, toolCallId, summary: result.error, ok: false, undoable: false };
  }

  const outcome = result.outcome;

  /*
   * 记下「用户批准了这个地址」。
   *
   * 记的是**已校验参数里的那个确切地址**（而不是模型给的原始字符串），
   * 因为下一次判断批准时用的也是校验后的值 —— 两者必须同源，
   * 否则会出现「批准了却记不上」或更糟的「记上了别的地址」。
   */
  if (tool.needsApproval === true && !tool.write) {
    const target = tool.approvalTarget?.(args);
    if (target) rememberUrlApproval(sessionId, target);
  }

  aiRepo.updateInvocation(invocationId, {
    status: 'executed',
    result: JSON.stringify({ content: outcome.content }),
    undoPayload: outcome.undo ? JSON.stringify(outcome.undo) : null,
  });

  insertToolResult(sessionId, toolCallId, outcome.content);

  return {
    sessionId,
    toolCallId,
    summary: outcome.summary,
    ok: true,
    // 只有真正写入了 undoPayload 的才有东西可撤
    undoable: outcome.undo != null,
  };
}

/* ==================== 撤销 ==================== */

/**
 * 撤销一次已执行的写操作（软删除它创建/改动的实体）。
 *
 * ## 为什么服务端不强制 10 秒窗口
 *
 * 文档里写的「10 秒内可撤销」是**界面上的**可用性设计，不是安全边界 ——
 * 撤销的是用户自己的数据，晚 5 秒撤销不会造成任何额外风险。
 * 服务端因此只校验「这条记录确实执行过、且带有撤销信息」，
 * 把时效留给界面控制（超时就不显示按钮）。
 *
 * @param invocationId 工具调用记录 id
 * @returns 撤销结果说明
 * @throws AppError(NOT_FOUND) 记录不存在
 * @throws AppError(CONFLICT) 记录不可撤销
 */
export function undoInvocation(invocationId: string): string {
  const invocation = aiRepo.findInvocationById(invocationId);
  if (!invocation) throw new AppError(ERROR_CODES.NOT_FOUND, '工具调用记录不存在');

  if (invocation.status === 'undone') {
    throw new AppError(ERROR_CODES.CONFLICT, '这个操作已经撤销过了');
  }
  if (invocation.status !== 'executed' || !invocation.undoPayload) {
    throw new AppError(ERROR_CODES.CONFLICT, '这个操作不支持撤销');
  }

  let undo: { entityType: string; entityId: string };
  try {
    undo = JSON.parse(invocation.undoPayload) as { entityType: string; entityId: string };
  } catch {
    throw new AppError(ERROR_CODES.CONFLICT, '撤销信息已损坏');
  }

  // 软删除：与用户手动删除走同一条路径，因此「撤销后」的状态
  // 与「他从来没用过这个工具」一致
  const deleted = softDeleteEntity(undo.entityType, undo.entityId);
  if (!deleted) {
    throw new AppError(ERROR_CODES.CONFLICT, '内容已不存在，无法撤销');
  }

  aiRepo.updateInvocation(invocationId, { status: 'undone', resolvedAt: Date.now() });
  return '已撤销';
}

/**
 * 软删除一个实体。
 *
 * ⚠️ 这里必须调**服务层**而不是仓储层。
 *
 * 各模块的 `deleteXxx()` 除了软删除还会清理全文索引
 * （`unindexEntity`）等连带状态。直接调仓储的 `softDelete` 会漏掉这些，
 * 症状是「撤销后内容在列表里不见了，却仍然搜得到」——
 * 一个不会报错、只是数据自相矛盾的 bug。
 *
 * @param entityType 实体类型
 * @param entityId 实体 id
 * @returns 是否确实删除了一行
 */
function softDeleteEntity(entityType: string, entityId: string): boolean {
  try {
    if (entityType === 'todo') {
      todoService.deleteTodo(entityId);
      return true;
    }
    if (entityType === 'note') {
      noteService.deleteNote(entityId);
      return true;
    }
    if (entityType === 'bookmark') {
      bookmarkService.deleteBookmark(entityId);
      return true;
    }
  } catch {
    // 不存在或已被删除：交给调用方报「内容已不存在，无法撤销」
    return false;
  }

  return false;
}

/* ==================== 查询 ==================== */

/**
 * 会话行 → 对外的工具调用对象。
 *
 * @param row 记录行
 * @returns DTO
 */
export function toInvocationDto(row: aiRepo.InvocationRow): ToolInvocation {
  // 不给初值：try 与 catch 都会赋值，初值只会是死代码
  let args: Record<string, unknown>;
  try {
    args = JSON.parse(row.arguments) as Record<string, unknown>;
  } catch {
    args = {};
  }

  let result: unknown = null;
  if (row.result) {
    try {
      result = JSON.parse(row.result);
    } catch {
      result = null;
    }
  }

  let undoPayload: unknown = null;
  if (row.undoPayload) {
    try {
      undoPayload = JSON.parse(row.undoPayload);
    } catch {
      undoPayload = null;
    }
  }

  return {
    id: row.id,
    messageId: row.messageId,
    toolName: row.toolName,
    // 不看门控地查：已落库的记录必须始终能正确展示
    kind: isWriteTool(row.toolName) ? 'write' : 'read',
    arguments: args,
    status:
      row.status === 'pending' ||
      row.status === 'confirmed' ||
      row.status === 'rejected' ||
      row.status === 'executed' ||
      row.status === 'failed' ||
      row.status === 'undone'
        ? row.status
        : 'failed',
    result,
    undoPayload,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
  };
}

/**
 * 取待确认的写操作列表。
 *
 * @param sessionId 限定会话；不传表示全部
 * @returns 记录列表（按时间正序）
 */
export function listInvocations(sessionId?: string): ToolInvocation[] {
  return aiRepo.listPendingInvocations(sessionId).map(toInvocationDto);
}
