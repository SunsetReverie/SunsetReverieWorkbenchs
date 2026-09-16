import type { ChatMessage } from './prompt';

/**
 * 上下文窗口管理。
 *
 * ## 为什么必须截断
 *
 * 对话历史会一直长下去，而上游模型有个硬上限。不截断的话，
 * 迟早会遇到「请求被上游以 400 拒绝」，而且**报错信息通常不会告诉你是历史太长**——
 * 用户看到的是「AI 服务出错」，无从下手。
 *
 * ## 为什么不引 tokenizer
 *
 * 精确的 token 计数要引对应模型的 tokenizer（体积大、且每个模型都不一样）。
 * 这里用**字符数估算**：中文约 1 字符 1 token，英文约 4 字符 1 token，
 * 取一个偏保守的换算系数，留出余量即可 —— 我们只需要「不超上限」，
 * 不需要「刚好用满」。
 */

/**
 * 字符数 → token 的保守估算。
 *
 * 取 1.5（而不是中文的 1 或英文的 4）：宁可多算一点、少放几轮历史，
 * 也不要因为估少了而被上游拒绝。
 */
const CHARS_PER_TOKEN = 1.5;

/**
 * 估算一段文本的 token 数。
 *
 * @param text 文本
 * @returns 估算出的 token 数（向上取整）
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * 估算一组消息的 token 数。
 *
 * @param messages 消息列表
 * @returns 估算总量
 */
export function estimateMessagesTokens(messages: readonly ChatMessage[]): number {
  // 每条消息有固定的结构开销（role、分隔符），按 4 个 token 计
  return messages.reduce((sum, message) => sum + estimateTokens(message.content) + 4, 0);
}

/** 截断选项 */
export interface TruncateOptions {
  /** token 预算 */
  budget: number;
  /** system 消息单独占的预算（不参与轮次截断） */
  systemBudget?: number;
}

/** 截断结果 */
export interface TruncateResult {
  /** 保留的消息 */
  messages: ChatMessage[];
  /** 是否发生了截断 */
  truncated: boolean;
  /** 被丢弃的消息条数 */
  droppedCount: number;
}

/**
 * 按预算截断历史消息。
 *
 * 三条规则：
 *
 * 1. **system 消息永远保留**。丢系统提示词等于丢掉了工具说明与安全约定，
 *    模型会开始「自由发挥」。
 * 2. **从最新往前保留**：越近的对话越相关。
 * 3. **截断点必须落在完整轮次上** —— 即以 `user` 消息开头。
 *    切一半的对话（比如只留 assistant 的回复、丢掉它对应的提问）
 *    会让模型看到一段没有上下文的独白，回答质量明显下降。
 *
 * @param messages 完整历史（不含 system，调用方单独传入）
 * @param options 预算
 * @returns 截断结果
 */
export function truncateMessages(
  messages: readonly ChatMessage[],
  options: TruncateOptions,
): TruncateResult {
  const budget = Math.max(0, options.budget - (options.systemBudget ?? 0));

  /** 从尾部累积 */
  const kept: ChatMessage[] = [];
  let used = 0;

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;

    const cost = estimateTokens(message.content) + 4;
    // `kept.length > 0` 这个条件是有意的：**至少保留一条消息**。
    // 用户刚发的那条若本身就超出预算，丢掉它会让上游收到一个空对话、
    // 报出与真实原因无关的错（「缺少消息」而不是「太长」）。
    // 长度是否可接受由调用方在入口处校验（契约里的 max），不在这里悄悄吞掉。
    if (used + cost > budget && kept.length > 0) break;

    kept.unshift(message);
    used += cost;
  }

  // 把起点前移到最近的 user 消息：从中间切开会让模型看到没有提问的回答
  const firstUser = kept.findIndex((message) => message.role === 'user');
  const aligned = firstUser > 0 ? kept.slice(firstUser) : kept;

  // 若截断后连一条 user 消息都没有（比如历史全是工具消息），
  // 说明这段历史无法构成一轮对话 —— 返回空数组，由调用方决定怎么办，
  // 而不是硬塞一段无意义的上下文进去
  const hasUser = aligned.some((message) => message.role === 'user');

  return {
    messages: hasUser ? aligned : [],
    truncated: aligned.length < messages.length,
    droppedCount: messages.length - aligned.length,
  };
}

/**
 * 计算还剩多少 token 空间给模型的回复。
 *
 * @param messages 已组装好的消息
 * @param modelLimit 模型的总上限
 * @param reservedForReply 期望留给回复的额度
 * @returns 本次可用的输入预算
 */
export function inputBudget(
  messages: readonly ChatMessage[],
  modelLimit: number,
  reservedForReply: number,
): number {
  return Math.max(0, modelLimit - reservedForReply - estimateMessagesTokens(messages));
}

/**
 * 修剪历史里**残缺的工具调用块**。
 *
 * ## 为什么必须有这一步
 *
 * `truncateMessages` 是**从尾部累积**的，因此停下的位置可能落在
 * 一个「工具块」内部，产生两种非法形状：
 *
 * ```
 * ① assistant(tool_calls: call_A, call_B)   ← 保留了
 *    tool(call_A 的结果)                     ← 被丢弃
 *    tool(call_B 的结果)                     ← 保留了
 *
 * ② tool(call_A 的结果)                      ← assistant 已被丢弃
 * ```
 *
 * 两种都会让上游直接拒绝（要求每个 `tool_calls` 都能找到对应结果），
 * 报出的文案是「tool_calls must be followed by tool messages」——
 * 与真正的原因（上下文超长被截断）毫不相干，极难排查。
 *
 * ## 为什么是按全表过滤，而不是只修开头
 *
 * 直觉上「从尾部截断」只会破坏开头，但那是调用方的实现细节。
 * 这个函数是导出的，任何地方都可能拿任意列表来调它；
 * 只在开头对齐会让中间的残缺块**静默留下**——
 * 而它造成的症状与开头残缺完全一样（上游 400）。
 * 因此这里按全表处理，不假设入参的形状。
 *
 * @param messages 消息列表
 * @returns 已剔除残缺工具块的消息列表
 */
export function trimToolBlocks(messages: readonly ChatMessage[]): ChatMessage[] {
  /** 已有结果的调用 id */
  const answered = new Set(
    messages
      .filter((message) => message.role === 'tool' && message.toolCallId)
      .map((message) => message.toolCallId as string),
  );

  // 第一遍：丢掉「调用了但结果不全」的 assistant
  const withoutIncomplete = messages.filter((message) => {
    if (message.role !== 'assistant' || !message.toolCalls || message.toolCalls.length === 0) {
      return true;
    }
    return message.toolCalls.every((call) => answered.has(call.id));
  });

  /** 仍留在列表里的调用 id */
  const keptCalls = new Set(
    withoutIncomplete.flatMap((message) =>
      message.role === 'assistant' && message.toolCalls
        ? message.toolCalls.map((call) => call.id)
        : [],
    ),
  );

  // 第二遍：丢掉孤儿 tool 消息（它对应的 assistant 已经不在列表里）
  return withoutIncomplete.filter(
    (message) =>
      message.role !== 'tool' || (message.toolCallId ? keptCalls.has(message.toolCallId) : false),
  );
}
