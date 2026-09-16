import { and, count, desc, eq, isNull, like, lt, sql } from 'drizzle-orm';
import { getDb } from '../db';
import { chatMessages, chatSessions, toolInvocations } from '../db/schema';

/**
 * AI 助手仓储。
 *
 * 与其它模块一致：只做存取，不判断业务语义。有一处例外是
 * **流式遗留态的收抬**（见 `reconcileStreaming`）—— 那不是业务判断，
 * 而是「同一份数据有多个来源在写」时的一致性修补。
 */

export type SessionRow = typeof chatSessions.$inferSelect;
export type SessionInsert = typeof chatSessions.$inferInsert;
export type MessageRow = typeof chatMessages.$inferSelect;
export type MessageInsert = typeof chatMessages.$inferInsert;
export type InvocationRow = typeof toolInvocations.$inferSelect;
export type InvocationInsert = typeof toolInvocations.$inferInsert;

/* ==================== 会话 ==================== */

/**
 * 会话列表（按更新时间倒序，游标分页）。
 *
 * @param options 搜索词、游标与条数
 * @returns 会话行列表
 */
export function listSessions(options: {
  q?: string;
  cursorUpdatedAt?: number;
  limit: number;
}): SessionRow[] {
  const conditions = [isNull(chatSessions.deletedAt)];
  if (options.q) conditions.push(like(chatSessions.title, `%${options.q}%`));
  if (options.cursorUpdatedAt !== undefined) {
    conditions.push(lt(chatSessions.updatedAt, options.cursorUpdatedAt));
  }

  return getDb()
    .select()
    .from(chatSessions)
    .where(and(...conditions))
    .orderBy(desc(chatSessions.updatedAt))
    .limit(options.limit)
    .all();
}

/**
 * 按 id 查会话。
 *
 * @param id 会话 id
 * @returns 会话行；不存在或已删除为 null
 */
export function findSessionById(id: string): SessionRow | null {
  return (
    getDb()
      .select()
      .from(chatSessions)
      .where(and(eq(chatSessions.id, id), isNull(chatSessions.deletedAt)))
      .limit(1)
      .all()[0] ?? null
  );
}

/**
 * 插入会话。
 *
 * @param row 会话行
 */
export function insertSession(row: SessionInsert): void {
  getDb().insert(chatSessions).values(row).run();
}

/**
 * 更新会话。
 *
 * @param id 会话 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function updateSession(id: string, patch: Partial<SessionInsert>): boolean {
  const result = getDb().update(chatSessions).set(patch).where(eq(chatSessions.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 软删除会话。
 *
 * @param id 会话 id
 * @param now 当前时间
 * @returns 是否确实删到一行
 */
export function softDeleteSession(id: string, now: number): boolean {
  const result = getDb()
    .update(chatSessions)
    .set({ deletedAt: now, updatedAt: now })
    .where(and(eq(chatSessions.id, id), isNull(chatSessions.deletedAt)))
    .run();
  return Number(result.changes) > 0;
}

/**
 * 批量取各会话的消息数（列表展示用，避免 N+1）。
 *
 * @param sessionIds 会话 id 列表
 * @returns 会话 id → 消息数
 */
export function messageCounts(sessionIds: readonly string[]): Map<string, number> {
  const result = new Map<string, number>();
  if (sessionIds.length === 0) return result;

  const rows = getDb()
    .select({ sessionId: chatMessages.sessionId, value: count() })
    .from(chatMessages)
    .where(
      sql`${chatMessages.sessionId} IN (${sql.join(
        sessionIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .groupBy(chatMessages.sessionId)
    .all();

  for (const row of rows) result.set(row.sessionId, Number(row.value));
  return result;
}

/* ==================== 消息 ==================== */

/**
 * 取某会话的全部消息（按时间升序）。
 *
 * @param sessionId 会话 id
 * @returns 消息行列表
 */
export function listMessages(sessionId: string): MessageRow[] {
  return getDb()
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(chatMessages.createdAt, chatMessages.id)
    .all();
}

/**
 * 按 id 查消息。
 *
 * @param id 消息 id
 * @returns 消息行；不存在为 null
 */
export function findMessageById(id: string): MessageRow | null {
  return (
    getDb().select().from(chatMessages).where(eq(chatMessages.id, id)).limit(1).all()[0] ?? null
  );
}

/**
 * 插入消息。
 *
 * @param row 消息行
 */
export function insertMessage(row: MessageInsert): void {
  getDb().insert(chatMessages).values(row).run();
}

/**
 * 更新消息。
 *
 * @param id 消息 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function updateMessage(id: string, patch: Partial<MessageInsert>): boolean {
  const result = getDb().update(chatMessages).set(patch).where(eq(chatMessages.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * 删除某会话里最后一条 assistant 消息（「重新生成」用）。
 *
 * @param sessionId 会话 id
 * @returns 被删除的消息行；没有则返回 null
 */
export function deleteLastAssistant(sessionId: string): MessageRow | null {
  const last = (
    getDb()
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.role, 'assistant')))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(1)
      .all() as MessageRow[]
  )[0];

  if (!last) return null;
  // 关联的 tool_invocations 由外键 CASCADE 一并删除
  getDb().delete(chatMessages).where(eq(chatMessages.id, last.id)).run();
  return last;
}

/**
 * 收抬「流式遗留态」的消息。
 *
 * 进程被强杀时，正在生成的那条消息会永远停在 `streaming` ——
 * 界面上表现为「一直在转圈」，而历史记录也不可信。
 * 启动时把这类消息一律标记为 `aborted`。
 *
 * ⚠️ 判据是「所有 streaming 消息」而不是「超过某个时长」：
 * 服务刚启动时不可能有正在进行的生成（生成由本进程发起），
 * 因此启动时刻的 streaming 一定是遗留的。这比按时长猜测可靠得多。
 *
 * @param now 当前时间
 * @returns 被收抬的消息条数
 */
export function reconcileStreaming(now: number): number {
  const result = getDb()
    .update(chatMessages)
    .set({ status: 'aborted' })
    .where(eq(chatMessages.status, 'streaming'))
    .run();
  void now;
  return Number(result.changes);
}

/* ==================== 工具调用留痕 ==================== */

/**
 * 插入一条工具调用记录。
 *
 * @param row 记录行
 */
export function insertInvocation(row: InvocationInsert): void {
  getDb().insert(toolInvocations).values(row).run();
}

/**
 * 按 id 查工具调用。
 *
 * @param id 记录 id
 * @returns 记录行；不存在为 null
 */
export function findInvocationById(id: string): InvocationRow | null {
  return (
    getDb().select().from(toolInvocations).where(eq(toolInvocations.id, id)).limit(1).all()[0] ??
    null
  );
}

/**
 * 更新工具调用记录。
 *
 * @param id 记录 id
 * @param patch 待更新字段
 * @returns 是否确实更新了一行
 */
export function updateInvocation(id: string, patch: Partial<InvocationInsert>): boolean {
  const result = getDb().update(toolInvocations).set(patch).where(eq(toolInvocations.id, id)).run();
  return Number(result.changes) > 0;
}

/**
 * **带状态条件**地更新工具调用记录（CAS）。
 *
 * ⚠️ 与 `updateInvocation` 的区别就在这里，绝不能互相替换：
 * `updateInvocation` 的条件只有 `id`，因此「把一条已经 executed 的记录
 * 再改成 confirmed」也会成功 —— 而 `confirmInvocation` 正是靠「改到了」
 * 来判断「这条还是 pending、归我处理」。
 *
 * 拿它做状态迁移会出现：重复点击 → 两次都改到 → **工具被执行两次**。
 * 对「创建待办」是多出一条数据，对「追加内容」是内容翻倍。
 *
 * @param id 记录 id
 * @param expectedStatus 期望的当前状态
 * @param patch 待更新字段
 * @returns 是否确实从 `expectedStatus` 迁移过来了
 */
export function updateInvocationIfStatus(
  id: string,
  expectedStatus: string,
  patch: Partial<InvocationInsert>,
): boolean {
  const result = getDb()
    .update(toolInvocations)
    .set(patch)
    .where(and(eq(toolInvocations.id, id), eq(toolInvocations.status, expectedStatus)))
    .run();

  return Number(result.changes) > 0;
}

/**
 * 取仍待用户确认的工具调用。
 *
 * 用 JOIN 直接在库侧筛，而不是「先取一批 messageId 再按 id 查」——
 * 后者在会话多、消息多的时候会把大量无用 id 拼进 SQL，
 * 而且分两次查询之间状态可能变化。
 *
 * @param sessionId 限定会话；不传表示全部
 * @returns 记录列表（按创建时间正序）
 */
export function listPendingInvocations(sessionId?: string): InvocationRow[] {
  return getDb()
    .select({ invocation: toolInvocations })
    .from(toolInvocations)
    .innerJoin(chatMessages, eq(chatMessages.id, toolInvocations.messageId))
    .where(
      sessionId
        ? and(eq(toolInvocations.status, 'pending'), eq(chatMessages.sessionId, sessionId))
        : eq(toolInvocations.status, 'pending'),
    )
    .orderBy(toolInvocations.createdAt)
    .all()
    .map((row) => row.invocation);
}

/**
 * 取某条消息下的工具调用记录。
 *
 * @param messageIds 消息 id 列表
 * @returns 消息 id → 记录列表
 */
export function listInvocationsByMessages(
  messageIds: readonly string[],
): Map<string, InvocationRow[]> {
  const result = new Map<string, InvocationRow[]>();
  if (messageIds.length === 0) return result;

  const rows = getDb()
    .select()
    .from(toolInvocations)
    .where(
      sql`${toolInvocations.messageId} IN (${sql.join(
        messageIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .orderBy(toolInvocations.createdAt)
    .all();

  for (const row of rows) {
    const list = result.get(row.messageId);
    if (list) list.push(row);
    else result.set(row.messageId, [row]);
  }

  return result;
}
