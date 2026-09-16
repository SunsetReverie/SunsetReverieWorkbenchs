import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { decodeSse, parseSseData } from '@workbench/core';
import {
  API_PREFIX,
  SSE_EVENTS,
  type ChatMessage,
  type ChatSession,
  type SseError,
} from '@workbench/shared';
import { api } from '../api/client';

/**
 * AI 助手前端状态。
 *
 * ## 为什么用 `fetch` 而不是 `EventSource`
 *
 * `EventSource` 是浏览器为 SSE 提供的原生客户端，但它有三条硬限制：
 * 1. **只能发 GET**，无法携带 JSON 请求体；
 * 2. **不能自定义请求头**，因此无法加 CSRF 之类的头；
 * 3. **无法主动中断**（只能 `close()`，而服务端不一定能感知到）。
 *
 * 用 `fetch` + 手动读流可以完全掌控这三件事，代价是要自己解析 SSE 分帧 ——
 * 而那件事已经由 `packages/core` 的 `decodeSse` 做完了
 * （与**服务端编码**共用同一份实现，并且有跨分片的测试）。
 *
 * ## 两个必须处理的性能问题
 *
 * 1. **渲染节流**：模型每秒可能吐几十上百个分片，而每次更新都要把
 *    整段 Markdown 重新解析一遍。不节流的话复杂度是 O(n²) ——
 *    一段长回复会把主线程占满、输入框卡到无法输入。
 *    这里把「累积」与「渲染」分开：累积用普通变量（不触发响应式），
 *    每 90ms 才同步一次到响应式状态。
 * 2. **非响应式累积**：所以下面那些 `rawXxx` 刻意**不是** `ref`。
 *    写成 `ref` 就退化成「每个分片都触发一次渲染」。
 */

/** 渲染节流间隔：90ms 约等于每秒 11 次，肉眼看是「连续吐字」 */
const FLUSH_INTERVAL_MS = 90;

export const useAiStore = defineStore('ai', () => {
  /* ==================== 会话 ==================== */

  const sessions = ref<ChatSession[]>([]);
  const activeId = ref<string | null>(null);
  /** 游标分页：下一页的游标；null 表示没有更多 */
  const nextCursor = ref<string | null>(null);
  const loadingSessions = ref(false);
  const keyword = ref('');

  /* ==================== 消息 ==================== */

  const messages = ref<ChatMessage[]>([]);
  const loadingMessages = ref(false);

  /* ==================== 流式状态 ==================== */

  /** 正在生成 */
  const streaming = ref(false);
  /** 正在生成的 assistant 消息 id（中断时要用它） */
  const streamingId = ref<string | null>(null);
  /** 节流后用于渲染的正文 */
  const streamingText = ref('');
  /** 节流后用于渲染的推理过程 */
  const streamingReasoning = ref('');
  /** 本次流的错误（有值时界面显示错误态与重试入口） */
  const streamError = ref<SseError | null>(null);

  /** 当前请求的中断控制器 */
  let controller: AbortController | null = null;
  /** 非响应式累积缓冲：见文件头第 2 条的说明 */
  let rawContent = '';
  let rawReasoning = '';
  let flushTimer: number | null = null;

  /** 当前会话 */
  const activeSession = computed(
    () => sessions.value.find((item) => item.id === activeId.value) ?? null,
  );

  /** 是否可以发送（有会话、有内容、不在生成中） */
  const canSend = computed(() => activeId.value !== null && !streaming.value);

  /* ==================== 节流刷新 ==================== */

  /**
   * 安排一次刷新（合并同一窗口内的多次分片）。
   */
  function scheduleFlush(): void {
    if (flushTimer !== null) return;

    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      streamingText.value = rawContent;
      streamingReasoning.value = rawReasoning;
    }, FLUSH_INTERVAL_MS);
  }

  /**
   * 立即刷新（流结束时用，避免最后一段内容要等一个节流窗口才出现）。
   */
  function flushNow(): void {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    streamingText.value = rawContent;
    streamingReasoning.value = rawReasoning;
  }

  /**
   * 清空流式缓冲。
   */
  function resetBuffers(): void {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    rawContent = '';
    rawReasoning = '';
    streamingText.value = '';
    streamingReasoning.value = '';
    streamingId.value = null;
    streamError.value = null;
  }

  /* ==================== 会话操作 ==================== */

  /**
   * 拉取会话列表。
   *
   * @param options 是否追加（翻页）与是否重置关键词筛选
   */
  async function loadSessions(options: { append?: boolean } = {}): Promise<void> {
    loadingSessions.value = true;
    try {
      const result = await api.get<{ list: ChatSession[]; nextCursor: string | null }>(
        '/ai/sessions',
        {
          ...(keyword.value ? { q: keyword.value } : {}),
          ...(options.append && nextCursor.value ? { cursor: nextCursor.value } : {}),
          limit: 20,
        },
      );

      sessions.value = options.append ? [...sessions.value, ...result.list] : result.list;
      nextCursor.value = result.nextCursor;

      // 首次加载或当前会话已被删除时，自动选中第一条
      if (!activeId.value || !sessions.value.some((item) => item.id === activeId.value)) {
        const first = sessions.value[0];
        if (first) await selectSession(first.id);
        else {
          activeId.value = null;
          messages.value = [];
        }
      }
    } catch {
      // 列表拉取失败不清空已有内容：显示旧列表比整块空白更能说明「是刷新失败」
    } finally {
      loadingSessions.value = false;
    }
  }

  /**
   * 选中会话并加载它的消息。
   *
   * @param id 会话 id
   */
  async function selectSession(id: string): Promise<void> {
    activeId.value = id;
    resetBuffers();
    loadingMessages.value = true;

    try {
      messages.value = await api.get<ChatMessage[]>(`/ai/sessions/${id}/messages`);
    } catch {
      messages.value = [];
    } finally {
      loadingMessages.value = false;
    }
  }

  /**
   * 新建会话。
   *
   * @returns 新会话；失败返回 null
   */
  async function createSession(): Promise<ChatSession | null> {
    try {
      const created = await api.post<ChatSession>('/ai/sessions', {});
      sessions.value = [created, ...sessions.value];
      activeId.value = created.id;
      messages.value = [];
      resetBuffers();
      return created;
    } catch {
      return null;
    }
  }

  /**
   * 删除会话。
   *
   * @param id 会话 id
   */
  async function removeSession(id: string): Promise<void> {
    await api.delete(`/ai/sessions/${id}`);
    sessions.value = sessions.value.filter((item) => item.id !== id);

    if (activeId.value === id) await loadSessions();
  }

  /**
   * 重命名会话。
   *
   * @param id 会话 id
   * @param title 新标题
   */
  async function renameSession(id: string, title: string): Promise<void> {
    const updated = await api.patch<ChatSession>(`/ai/sessions/${id}`, { title });
    const index = sessions.value.findIndex((item) => item.id === id);
    if (index >= 0) sessions.value[index] = updated;
  }

  /**
   * 导出会话为 Markdown 并触发下载。
   *
   * 导出在**客户端**触发保存而不是给一个下载链接：接口是 POST
   * （要带会话上下文），而浏览器的原生下载只认 GET。
   *
   * @param id 会话 id
   */
  async function exportSession(id: string): Promise<void> {
    const result = await api.post<{ markdown: string; messageCount: number }>(
      `/ai/sessions/${id}/export`,
      {},
    );

    const blob = new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const title = sessions.value.find((item) => item.id === id)?.title ?? '对话';

    anchor.href = url;
    anchor.download = `${title.replace(/[/\\?%*:|"<>]/g, '_')}.md`;
    anchor.click();

    // 必须释放：blob URL 会一直持有内存，直到页面卸载
    URL.revokeObjectURL(url);
  }

  /* ==================== 发送与流式接收 ==================== */

  /**
   * 处理一个 SSE 事件。
   *
   * @param event 事件名
   * @param payload 已解析的负载
   */
  function handleEvent(event: string, payload: unknown): void {
    if (event === 'meta') {
      const meta = payload as { userMessageId: string; assistantMessageId: string };
      streamingId.value = meta.assistantMessageId;
      return;
    }

    if (event === 'delta') {
      rawContent += (payload as { text: string }).text;
      scheduleFlush();
      return;
    }

    if (event === 'reasoning') {
      rawReasoning += (payload as { text: string }).text;
      scheduleFlush();
      return;
    }

    if (event === 'error') {
      streamError.value = payload as SseError;
      return;
    }

    // tool_call 在界面侧暂无消费方（后端当前也不向模型授予工具），
    // 其余未知事件一律忽略 —— 忽略比抛错安全：新版本服务端多发一个事件，
    // 不该让旧版前端整条流崩掉
  }

  /**
   * 发送一条消息并接收流式回复。
   *
   * @param content 消息内容
   * @param options 是否重新生成（丢弃上一条回复后重发）
   */
  async function send(content: string, options: { regenerate?: boolean } = {}): Promise<void> {
    const sessionId = activeId.value;
    if (!sessionId || streaming.value) return;

    streamError.value = null;
    resetBuffers();
    streaming.value = true;

    controller = new AbortController();

    // 乐观插入用户消息：不等 meta 返回就有反馈（网络往返可能几百毫秒）
    if (!options.regenerate) {
      messages.value.push({
        id: `local-${Date.now()}`,
        sessionId,
        role: 'user',
        content,
        reasoning: null,
        status: 'ok',
        toolCalls: [],
        toolCallId: null,
        promptTokens: null,
        completionTokens: null,
        createdAt: Date.now(),
      });
    }

    try {
      const response = await fetch(`${API_PREFIX}/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 会话在 httpOnly Cookie 里；同源请求需要显式带上
        credentials: 'include',
        body: JSON.stringify({
          sessionId,
          content: content || '（重新生成）',
          ...(options.regenerate ? { regenerate: true } : {}),
        }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        streamError.value = {
          kind: 'upstream',
          message: '无法建立连接，请稍后重试',
          retryable: true,
        };
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: false });
      let buffer = '';

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        // 复用与服务端编码配套的解码器：分片落在哪都不会丢事件
        const { events, rest } = decodeSse(buffer);
        buffer = rest;

        for (const event of events) {
          handleEvent(event.event, parseSseData<unknown>(event));
        }
      }

      flushNow();

      // meta 没到就结束了（比如服务端立刻失败）：给一个明确的结果，
      // 而不是留下一段永远「生成中」的空白
      if (streamingId.value === null && streamError.value === null) {
        streamError.value = { kind: 'upstream', message: '未收到回复，请重试', retryable: true };
      }

      await finalizeMessages();
    } catch (error) {
      flushNow();

      // 中断是预期行为：本地已经是「已中断」，不需要再报错
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (!aborted && streamError.value === null) {
        streamError.value = { kind: 'upstream', message: '连接中断，请重试', retryable: true };
      }

      await finalizeMessages(aborted);
    } finally {
      streaming.value = false;
      controller = null;
    }
  }

  /**
   * 结束一次生成后同步消息列表。
   *
   * 不用本地拼接去「猜」服务端的最终结果，而是**重新拉一次消息列表**：
   * 这条链路上服务端掌握着真实状态（内容、状态、用量），
   * 本地拼接出来的副本迟早与它不一致 —— 而那种不一致只在刷新后才暴露。
   *
   * @param aborted 是否为用户主动中断
   */
  async function finalizeMessages(aborted = false): Promise<void> {
    const sessionId = activeId.value;
    if (!sessionId) return;

    try {
      messages.value = await api.get<ChatMessage[]>(`/ai/sessions/${sessionId}/messages`);
    } catch {
      // 拉取失败时退化为本地拼接：至少让用户看到已经生成的内容，
      // 而不是让整段回复凭空消失
      const id = streamingId.value;
      const index = messages.value.findIndex((item) => item.id === id);
      if (index >= 0) {
        const current = messages.value[index];
        if (current) {
          messages.value[index] = {
            ...current,
            content: rawContent,
            reasoning: rawReasoning || null,
            status: aborted ? 'aborted' : streamError.value ? 'error' : 'ok',
          };
        }
      }
    }

    // 会话标题可能在首轮后由服务端生成，列表需要同步
    void loadSessions();
  }

  /**
   * 中断当前生成。
   */
  async function stop(): Promise<void> {
    const id = streamingId.value;

    // 两条路一起走，各自负责一件事：
    // 1. 通知服务端把消息标记为中断（数据库状态由它保证）；
    // 2. 断开本地读取，让界面立刻响应。
    // 只做第 2 件的话，服务端要等连接关闭事件才反应过来，
    // 中间那段时间它还在向上游拉数据（并计费）。
    if (id) void api.post('/ai/chat/abort', { messageId: id }).catch(() => undefined);

    controller?.abort();
    flushNow();

    const index = messages.value.findIndex((item) => item.id === id);
    if (index >= 0) {
      const current = messages.value[index];
      if (current) messages.value[index] = { ...current, content: rawContent, status: 'aborted' };
    }
  }

  /**
   * 重新生成最后一条回复。
   */
  async function regenerate(): Promise<void> {
    if (streaming.value || !activeId.value) return;

    // 取下最后一条用户消息的内容（服务端会复用库里那条，不重复写入）
    const lastUser = [...messages.value].reverse().find((item) => item.role === 'user');
    await send(lastUser?.content ?? '', { regenerate: true });
  }

  /** 退出登录时复位 */
  function reset(): void {
    controller?.abort();
    controller = null;
    resetBuffers();
    sessions.value = [];
    messages.value = [];
    activeId.value = null;
    nextCursor.value = null;
    keyword.value = '';
    streaming.value = false;
    loadingSessions.value = false;
    loadingMessages.value = false;
  }

  return {
    // 会话
    sessions,
    activeId,
    activeSession,
    nextCursor,
    loadingSessions,
    keyword,
    // 消息
    messages,
    loadingMessages,
    // 流式
    streaming,
    streamingId,
    streamingText,
    streamingReasoning,
    streamError,
    canSend,
    // 操作
    loadSessions,
    selectSession,
    createSession,
    removeSession,
    renameSession,
    exportSession,
    send,
    stop,
    regenerate,
    reset,
    // 事件名常量（供测试与界面共用，避免手写字符串）
    SSE_EVENTS,
  };
});
