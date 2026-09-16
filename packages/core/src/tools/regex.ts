/**
 * 正则测试：实时匹配与分组高亮。
 *
 * ## 两个必须处理的坑
 *
 * ### 1. 零宽匹配会死循环
 *
 * `/(?:)/g` 或 `a*` 这类模式能匹配空串。而 JS 的 `exec` 在**匹配到空串时
 * 不会推进 `lastIndex`**（否则就会跳过字符），于是 `while (exec())` 会
 * 在同一位置无限循环 —— 表现是整个页面卡死，没有任何错误信息。
 * 必须手动把 `lastIndex` 往前推一格。
 *
 * ### 2. 分组的位置需要 `d` 标志
 *
 * 高亮分组要知道每个捕获组在原文里的下标，而 `match.index` 只给了
 * 整个匹配的起点。`match.indices`（`d` 标志，ES2022）才有各组的区间。
 * 因此这里会**自动补上 `d`** —— 用户不需要知道这个细节。
 *
 * ## 已知的残余风险：灾难性回溯
 *
 * `/(a+)+$/` 这种模式在长输入上会指数级回溯，把主线程占满。
 * JS 里**没有**给正则设执行超时的手段（唯一可靠的办法是丢进 Worker
 * 再超时终止）。这里只做输入长度限制，把「自己写错正则把自己卡住」
 * 的风险降到可接受 —— 毕竟正则正是用户自己敲进去的。
 */

/**
 * 单次匹配允许的输入长度上限。
 *
 * 超过就拒绝执行，而不是尝试跑一遍看看 —— 灾难性回溯的代价是
 * 指数级的，试一次就可能卡死。
 */
export const MAX_REGEX_INPUT = 20_000;

/** 最多返回多少条匹配（防止「每个字符都匹配」的输入把结果撑爆） */
export const MAX_REGEX_MATCHES = 1000;

/** 一个捕获组 */
export interface RegexGroup {
  /** 组序号（从 1 开始） */
  ordinal: number;
  /** 命中的文本；未参与匹配（可选组未命中）时为 undefined */
  value: string | undefined;
  /** 在原文中的起点；未命中时为 null */
  index: number | null;
}

/** 一次匹配 */
export interface RegexMatch {
  /** 命中文本在原文中的起点 */
  index: number;
  /** 命中的文本 */
  text: string;
  /** 捕获组 */
  groups: RegexGroup[];
}

/** 匹配结果 */
export type RegexResult =
  | {
      ok: true;
      matches: RegexMatch[];
      /** 是否因为达到条数上限而截断 */
      truncated: boolean;
    }
  | { ok: false; error: string };

/**
 * 测试一个正则。
 *
 * @param pattern 模式（不含斜杠）
 * @param flags 标志（`g` / `i` / `m` / `s` 等；`d` 会自动补上）
 * @param text 待匹配的文本
 * @param options 选项
 * @returns 匹配结果
 */
export function testRegex(
  pattern: string,
  flags: string,
  text: string,
  options: { limit?: number } = {},
): RegexResult {
  if (!pattern) return { ok: false, error: '请输入正则表达式' };

  if (text.length > MAX_REGEX_INPUT) {
    return {
      ok: false,
      error: `输入过长（${text.length} 字符，上限 ${MAX_REGEX_INPUT}）—— 复杂正则在长文本上可能指数级回溯`,
    };
  }

  const limit = options.limit ?? MAX_REGEX_MATCHES;

  /*
   * 强制带 `g`：这是个「找出全部匹配」的工具。
   * 带 `y`（粘性）时不加 `g` —— 两者同时存在时 `y` 生效，
   * 而粘性匹配是「从 lastIndex 开始必须立刻匹配」，语义与全局搜索不同。
   */
  const wantSticky = flags.includes('y');
  const normalized = `${flags.replace(/[dy]/g, '')}${wantSticky ? 'y' : 'g'}d`;

  let regex: RegExp;
  try {
    regex = new RegExp(pattern, normalized);
  } catch (error) {
    // 重复标志（如 `gg`）或非法组合会在这里抛，文案本身已经足够清楚
    const message = error instanceof Error ? error.message : '正则表达式不合法';
    return { ok: false, error: message };
  }

  const matches: RegexMatch[] = [];
  let truncated = false;

  for (;;) {
    const match = regex.exec(text);
    if (!match) break;

    matches.push({
      index: match.index,
      text: match[0],
      groups: match.slice(1).map((value, offset) => {
        const range = match.indices?.[offset + 1];
        return {
          ordinal: offset + 1,
          value,
          index: range && value !== undefined ? range[0] : null,
        };
      }),
    });

    if (matches.length >= limit) {
      truncated = true;
      break;
    }

    /*
     * ★ 零宽匹配必须手动推进 lastIndex。
     * 不推的话 exec 会在同一位置反复返回同一个空匹配 —— 死循环、页面卡死。
     */
    if (match[0] === '') regex.lastIndex += 1;
    if (regex.lastIndex > text.length) break;
  }

  return { ok: true, matches, truncated };
}
