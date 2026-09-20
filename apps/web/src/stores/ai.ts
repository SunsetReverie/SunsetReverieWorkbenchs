import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { decodeSse, parseSseData } from '@workbench/core';
import { SSE_EVENTS, type ChatMessage, type ChatSession, type SseError } from '@workbench/shared';
import { api, apiUrl, authHeaders, fetchCredentials } from '../api/client';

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

/**
 * 界面上的工具调用卡片。
 *
 * `stale` 是一个必要的状态：确认请求返回 409 时，说明这条记录**已经被
 * 处理过了**（另一个标签页点过、或重复点击）。此时它的真实状态在服务端，
 * 而「待确认列表」里已经查不到它，本地无从得知是执行了还是被拒了 ——
 * 如实显示「已由其它操作处理」比猜一个状态诚实。
 */
export interface ToolCard {
  id: string;
  /**
   * 读 / 写。
   *
   * 读工具（如读取网页）**不需要确认**，但同样要显示 ——
   * 用户得知道模型读了哪个网址，否则无法判断答案的出处。
   * 界面据这个字段决定是显示确认按钮，还是只显示一条记录。
   */
  kind: 'read' | 'write';
  name: string;
  /** 已校验的参数（与服务端最终执行的是同一份） */
  arguments: Record<string, unknown>;
  /** 服务端生成的影响范围摘要 */
  summary: string;
  /** pending | running | executed | rejected | failed | undone | stale */
  status: string;
  /** 执行结果或失败原因 */
  result: string;
  /** 是否提供撤销入口 */
  undoable: boolean;
  /**
   * 是否因为「本会话已批准过这个确切地址」而跳过了询问。
   *
   * 卡片据此说明原因：用户对「它为什么没问我」必须能立刻得到答案。
   */
  remembered: boolean;
  /**
   * 是否来自缓存（**没有再访问目标站点**）。
   *
   * 与 `remembered` 是两件事，不能合并：那是「没再问你」，
   * 这是「没再发请求」，两者可以各自成立，界面上的说法也不同。
   */
  cached: boolean;
  /** 所属的 assistant 消息（内联渲染用） */
  messageId: string | null;
}

/** 工具名 → 中文标签（只用于界面展示；未知工具回落到原名） */
const TOOL_LABELS: Record<string, string> = {
  search_all: '全库检索',
  search_notes: '搜索笔记',
  get_note: '读取笔记',
  list_todos: '查看待办',
  get_stats: '查看统计',
  list_bookmarks: '查看收藏',
  list_bookmark_categories: '查看收藏分类',
  fetch_url: '读取网页',
  create_todo: '创建待办',
  update_todo: '修改待办',
  complete_todo: '标记待办完成',
  create_note: '创建笔记',
  append_note: '追加笔记内容',
  create_bookmark: '新建收藏',
  save_memory: '保存记忆',
  delete_memory: '删除记忆',
};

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

  /** 工具调用卡片（按 invocationId 索引） */
  const toolCards = ref<Record<string, ToolCard>>({});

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
   * 消费一个 SSE 响应体。
   *
   * 抽出来是因为**两个**端点会返回流：`/ai/chat`（发消息）与
   * `/ai/tools/invocations/:id/confirm`（确认后继续生成）。
   * 两份实现的话，节流、分帧、错误处理迟早只有一份被修。
   *
   * @param response 流式响应（调用方已确认 ok）
   */
  async function consumeStream(response: Response): Promise<void> {
    if (!response.body) return;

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
  }

  /**
   * 处理一个 SSE 事件。
   *
   * @param event 事件名
   * @param payload 已解析的负载
   */
  function handleEvent(event: string, payload: unknown): void {
    /*
     * 非 JSON 的帧（心跳、代理注入的提示行）解析出来是 null。
     * 一律忽略：带着 null 往下走会在取字段时抛错，
     * 症状是「某次流莫名其妙断在某一条事件上」。
     */
    if (payload === null) return;

    if (event === 'meta') {
      const meta = payload as { userMessageId: string; assistantMessageId: string };
      streamingId.value = meta.assistantMessageId;

      /*
       * 必须把正在生成的 assistant 消息插进列表。
       *
       * 渲染载体是 displayMessages(只遍历 messages),不插的话这条消息
       * 根本不在列表里,streamingText 无处渲染 —— 内容要等生成全部结束、
       * finalizeMessages 重新拉取后才一次性出现,流式输出形同虚设。
       * 占位内容为空,随后续 delta / reasoning 事件逐步填充。
       */
      if (!messages.value.some((item) => item.id === meta.assistantMessageId)) {
        messages.value.push({
          id: meta.assistantMessageId,
          sessionId: activeId.value ?? '',
          role: 'assistant',
          content: '',
          reasoning: null,
          status: 'streaming',
          toolCalls: [],
          toolCallId: null,
          promptTokens: null,
          completionTokens: null,
          createdAt: Date.now(),
        });
      }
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

    if (event === 'tool_call') {
      const call = payload as {
        id: string;
        kind: 'read' | 'write';
        name: string;
        arguments: Record<string, unknown>;
        summary: string;
        requiresConfirm: boolean;
        remembered?: boolean;
      };

      const { requiresConfirm } = call;
      const existing = toolCards.value[call.id];

      /*
       * `cached` 此刻还**不可能知道**：是否命中缓存是执行之后才知道的事实，
       * 它由随后的 `tool_result` 事件带上。这里保留已有值（或 false），
       * 而不是猜一个 —— 猜错的代价是界面声称「来自缓存」而实际刚抓过。
       */
      const cached = existing?.cached ?? false;

      toolCards.value = {
        ...toolCards.value,
        [call.id]: {
          id: call.id,
          kind: call.kind,
          name: call.name,
          arguments: call.arguments,
          summary: call.summary,
          /*
           * 状态只看**要不要用户确认**，不看读/写。
           *
           * 曾经写成 `kind === 'read' ? 'running' : 'pending'` ——
           * 那在「读操作一律直接执行」时是对的，但读取网页改成逐次批准之后
           * 就错了：首次读取的卡片会被置为「读取中」，
           * 于是**连「允许」按钮都不显示，用户永远无法批准**。
           */
          status: requiresConfirm ? 'pending' : 'running',
          result: existing?.result ?? '',
          undoable: false,
          remembered: call.remembered === true,
          cached,
          // 此刻正在生成的就是它所属的消息，直接挂上去
          messageId: existing?.messageId ?? streamingId.value,
        },
      };
      return;
    }

    if (event === 'tool_result') {
      const result = payload as {
        id: string;
        ok: boolean;
        summary: string;
        undoable: boolean;
        cached?: boolean;
      };
      const card = toolCards.value[result.id];
      if (!card) return;

      /*
       * 读与写的「没成功」是两件事：
       * - 写操作 ok=false 是**用户拒绝**（正常流程）；
       * - 读操作 ok=false 是**读取失败**（要如实显示为失败）。
       * 混成同一个状态会让用户以为「AI 想读网页但被我拒绝了」，
       * 而他根本没做过这个决定。
       */
      const status = result.ok ? 'executed' : card.kind === 'read' ? 'failed' : 'rejected';

      toolCards.value = {
        ...toolCards.value,
        [result.id]: {
          ...card,
          status,
          result: result.summary,
          undoable: result.undoable,
          // 是否命中缓存只有到这里才知道
          cached: result.cached === true,
        },
      };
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
    } else {
      /*
       * 与服务端 deleteLastAssistant 对齐：重生成会丢弃上一条回复。
       * 本地不移除的话，生成期间新旧两条回复会同时挂在列表里，
       * 直到 finalizeMessages 重新拉取才消失。
       */
      const roles = messages.value.map((item) => item.role);
      const lastAssistantIndex = roles.lastIndexOf('assistant');
      if (lastAssistantIndex >= 0) messages.value.splice(lastAssistantIndex, 1);
    }

    try {
      // 地址经 apiUrl 解析：桌面端远程模式下不能再用相对路径
      const response = await fetch(apiUrl('/ai/chat'), {
        method: 'POST',
        // 浏览器形态靠 Cookie、桌面端形态靠 Bearer，两者都由 client.ts 统一决定
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: fetchCredentials(),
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

      await consumeStream(response);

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

  /* ==================== 已批准读取的地址 ==================== */

  /** 用户已批准 AI 读取的地址（设置页展示与撤销用） */
  const approvedUrls = ref<Array<{ id: string; url: string; approvedAt: number }>>([]);

  /**
   * 拉取已批准的地址列表。
   */
  async function loadApprovedUrls(): Promise<void> {
    try {
      approvedUrls.value =
        await api.get<Array<{ id: string; url: string; approvedAt: number }>>('/ai/web-approvals');
    } catch {
      // 拉取失败不影响其它功能：这只是「让你看得见授权」的列表
    }
  }

  /**
   * 撤销一条授权。撤销后同一个地址会重新开始询问。
   *
   * @param id 记录 id
   */
  async function forgetApproval(id: string): Promise<void> {
    try {
      await api.delete('/ai/web-approvals/' + id);
      approvedUrls.value = approvedUrls.value.filter((item) => item.id !== id);
    } catch (error) {
      streamError.value = {
        kind: 'bad_request',
        message: error instanceof Error ? error.message : '撤销失败',
        retryable: false,
      };
    }
  }

  /* ==================== 工具调用 ==================== */

  /**
   * 从服务端同步「待确认」的写操作。
   *
   * 只用来补上**刷新页面后**的卡片：流式过程中收到的 `tool_call` 事件
   * 已经把卡片建好了，这里不重复拉取。
   *
   * @param sessionId 限定会话；不传表示全部
   */
  async function loadPendingInvocations(sessionId?: string): Promise<void> {
    try {
      const list = await api.get<
        Array<{
          id: string;
          toolName: string;
          kind: 'read' | 'write';
          arguments: Record<string, unknown>;
          messageId: string;
        }>
      >('/ai/tools/invocations', sessionId ? { sessionId } : {});

      const next = { ...toolCards.value };
      for (const item of list) {
        if (next[item.id]) continue;
        next[item.id] = {
          id: item.id,
          // ⚠️ kind 用服务端给的，不在前端按工具名猜：
          // 猜的那份映射会在新增工具时漏掉，而后果是卡片上的按钮文案是错的
          kind: item.kind,
          name: item.toolName,
          arguments: item.arguments,
          // 刷新后的卡片拿不到服务端摘要（它跟着事件走）——
          // 用工具名兜底，不要去猜参数的含义
          summary: TOOL_LABELS[item.toolName] ?? item.toolName,
          status: 'pending',
          result: '',
          undoable: false,
          remembered: false,
          cached: false,
          messageId: item.messageId,
        };
      }
      toolCards.value = next;
    } catch {
      // 拉取失败不影响对话：卡片缺失比整页报错好
    }
  }

  /**
   * 取某条消息下的工具卡片（内联渲染用）。
   *
   * @param messageId 消息 id
   * @returns 卡片列表
   */
  function cardsOf(messageId: string): ToolCard[] {
    return Object.values(toolCards.value).filter((card) => card.messageId === messageId);
  }

  /**
   * 确认或拒绝一次写操作。
   *
   * @param id 记录 id
   * @param approve 是否批准
   */
  async function confirmTool(id: string, approve: boolean): Promise<void> {
    const card = toolCards.value[id];
    // 待确认的卡片有两类：写操作（改数据）与需批准的读取（对外发请求）。
    // 两类都要用户点头，因此这里不再按 kind 过滤。
    // 已经执行中的读操作（status='running'）则不该再接受点击。
    if (!card || card.status !== 'pending' || streaming.value) return;

    toolCards.value = { ...toolCards.value, [id]: { ...card, status: 'running' } };
    streamError.value = null;
    resetBuffers();
    streaming.value = true;
    controller = new AbortController();

    try {
      const response = await fetch(apiUrl(`/ai/tools/invocations/${id}/confirm`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        credentials: fetchCredentials(),
        body: JSON.stringify({ approve }),
        signal: controller.signal,
      });

      if (!response.ok) {
        await applyHttpFailure(response, id);
        return;
      }

      await consumeStream(response);
      flushNow();
      await finalizeMessages();
    } catch (error) {
      flushNow();
      const aborted = error instanceof Error && error.name === 'AbortError';
      if (!aborted && streamError.value === null) {
        streamError.value = { kind: 'upstream', message: '操作失败，请重试', retryable: true };
      }
      await finalizeMessages(aborted);
    } finally {
      streaming.value = false;
      controller = null;
    }
  }

  /**
   * 处理确认接口的 HTTP 层失败。
   *
   * 最常见的是 409「已经处理过了」—— 用户在两个标签页里各点了一次，
   * 或重复点击。这不是错误操作，只是状态已经变了，因此要**如实告知**
   * 并重新同步，而不是把卡片留在「待确认」上让用户再点一次
   * （那样他只会再拿到一次 409）。
   *
   * @param response 失败响应
   * @param cardId 卡片 id
   */
  async function applyHttpFailure(response: Response, cardId: string): Promise<void> {
    let message = '操作失败，请重试';
    try {
      const body = (await response.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // 非 JSON 响应（网关错误页等）：用兜底文案
    }

    const card = toolCards.value[cardId];

    // 真实状态在服务端，本地无从推断 —— 409 一律标成「已处理」，
    // 再去拉一次消息列表让结果落地
    if (card) {
      toolCards.value = {
        ...toolCards.value,
        [cardId]: {
          ...card,
          status: response.status === 409 ? 'stale' : 'failed',
          result: message,
        },
      };
    }

    streamError.value = { kind: 'bad_request', message, retryable: false };
    await finalizeMessages();
  }

  /**
   * 撤销一次已执行的写操作。
   *
   * @param id 记录 id
   */
  async function undoTool(id: string): Promise<void> {
    const card = toolCards.value[id];
    if (!card || !card.undoable) return;

    try {
      await api.post('/ai/tools/invocations/' + id + '/undo', {});
      toolCards.value = {
        ...toolCards.value,
        [id]: { ...card, status: 'undone', undoable: false, result: '已撤销' },
      };
      await finalizeMessages();
    } catch (error) {
      streamError.value = {
        kind: 'bad_request',
        message: error instanceof Error ? error.message : '撤销失败',
        retryable: false,
      };
    }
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
    toolCards.value = {};
    approvedUrls.value = [];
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
    toolCards,
    approvedUrls,
    loadApprovedUrls,
    forgetApproval,
    cardsOf,
    loadPendingInvocations,
    confirmTool,
    undoTool,
    send,
    stop,
    regenerate,
    reset,
    // 事件名常量（供测试与界面共用，避免手写字符串）
    SSE_EVENTS,
  };
});
