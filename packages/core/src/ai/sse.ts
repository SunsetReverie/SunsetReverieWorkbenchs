/**
 * SSE（Server-Sent Events）的编解码。
 *
 * **编与解放在同一个文件、共用一份实现**，是刻意的：
 * 服务端按这个格式写、前端按这个格式读，两边各自实现的话，
 * 格式一旦有一点出入（多一个空格、少一个空行），
 * 症状会是「偶发丢事件」—— 最难查的那类问题。
 * 共用之后，「服务端编码 → 前端解析」可以在同一个测试里跑通。
 *
 * 格式规则（RFC 的 SSE 部分）：
 * ```
 * event: delta\n
 * data: {"text":"你好"}\n
 * \n                     ← 空行才代表事件结束
 * ```
 */

/** 一个已解码的事件 */
export interface SseEvent {
  /** 事件名；未声明时为 'message' */
  event: string;
  /** 事件的 data（多行 data 会用换行拼接） */
  data: string;
}

/**
 * 把一条事件编码成 SSE 帧。
 *
 * ⚠️ **data 一律 `JSON.stringify`**，绝不做字符串拼接。
 *
 * 原因不是风格问题：SSE 用空行分隔事件，而模型输出的文本里完全可能出现
 * `\n\ndata: {...}`。直接拼进去的话，模型就能**伪造一个额外事件** ——
 * 比如伪造一个 `tool_call`，让界面显示一个用户从未授权过的操作。
 * `JSON.stringify` 会把换行转义成 `\n` 两个字符，从根上断掉这条路。
 *
 * 事件名同理：只接受字母数字与下划线，避免被注入
 * `delta\ndata: ...` 这种「用换行注入新字段」的写法。
 *
 * @param event 事件名
 * @param payload 事件内容（会被 JSON 序列化）
 * @returns 可直接写入流的字符串
 * @throws Error 事件名含非法字符
 */
export function encodeSseEvent(event: string, payload: unknown): string {
  if (!/^[a-z][a-z0-9_]*$/i.test(event)) {
    throw new Error(`非法的事件名：${JSON.stringify(event)}`);
  }

  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/**
 * 编码一条注释行（心跳）。
 *
 * 以 `:` 开头的行会被客户端忽略，只用于让中间层知道连接还活着。
 *
 * @param text 注释内容
 * @returns 可直接写入流的字符串
 */
export function encodeSseComment(text: string): string {
  // 注释行同样不能含裸换行，否则会多出一个空行、被当成事件结束
  return `: ${text.replace(/[\r\n]+/g, ' ').trim()}\n\n`;
}

/** 解码结果 */
export interface SseDecodeResult {
  /** 本次能完整解析出的事件 */
  events: SseEvent[];
  /** 尚未凑成完整事件的残留（下次调用时要带上） */
  rest: string;
}

/**
 * 增量解析 SSE 文本。
 *
 * 网络分片**不会**按事件边界切：一个事件可能被拆在两次 `read()` 里，
 * 一次 `read()` 里也可能有半个事件 + 一个完整事件。
 * 因此这里不做「按块解析」，而是把没凑齐的尾部原样返回，
 * 由调用方在下一块之前拼上。
 *
 * @param buffer 累积到的文本
 * @returns 已解析出的事件与剩余文本
 *
 * @example
 * let buffer = '';
 * for await (const chunk of stream) {
 *   const { events, rest } = decodeSse(buffer + chunk);
 *   buffer = rest;
 *   for (const event of events) handle(event);
 * }
 */
export function decodeSse(buffer: string): SseDecodeResult {
  const events: SseEvent[] = [];

  // 统一换行符：不同上游可能用 \r\n
  let rest = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (;;) {
    const boundary = rest.indexOf('\n\n');
    // 没有空行 → 事件还没结束，整段留到下次
    if (boundary < 0) break;

    const block = rest.slice(0, boundary);
    rest = rest.slice(boundary + 2);

    let event = 'message';
    const dataLines: string[] = [];
    let hasField = false;

    for (const line of block.split('\n')) {
      // 注释行（心跳）：跳过
      if (line.startsWith(':')) continue;

      const colon = line.indexOf(':');
      if (colon < 0) continue;

      const field = line.slice(0, colon);
      // 规范：冒号后**至多**去掉一个空格
      const raw = line.slice(colon + 1);
      const value = raw.startsWith(' ') ? raw.slice(1) : raw;

      if (field === 'event') {
        event = value;
        hasField = true;
      } else if (field === 'data') {
        dataLines.push(value);
        hasField = true;
      }
      // id / retry 字段本项目不用，忽略即可
    }

    // 整块都是注释（比如只有心跳）时不产生事件
    if (!hasField) continue;

    events.push({ event, data: dataLines.join('\n') });
  }

  return { events, rest };
}

/**
 * 解析事件的 data 为对象。
 *
 * @param event 事件
 * @returns 解析结果；不是合法 JSON 时返回 null（调用方应跳过该事件而不是崩溃）
 */
export function parseSseData<T>(event: SseEvent): T | null {
  try {
    return JSON.parse(event.data) as T;
  } catch {
    // 上游/中间层可能塞进非 JSON 的心跳或代理提示，跳过即可
    return null;
  }
}
