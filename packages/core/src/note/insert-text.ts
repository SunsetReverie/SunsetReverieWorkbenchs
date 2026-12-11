/**
 * 笔记编辑器的纯文本插入规则。
 *
 * CodeMirror 的文档位置与 JS 字符串一样按 UTF-16 code unit 计，
 * 所以 emoji（代理对）可以直接按 `insert.length` 计算光标落点。
 */

/** 插入结果：新文档 + 新光标位置 */
export interface InsertTextResult {
  /** 插入后的完整文档 */
  text: string;
  /** 新光标位置（插入内容之后） */
  from: number;
  /** 新选区终点，与 from 相同表示光标 */
  to: number;
}

/**
 * 在指定选区插入文本。
 *
 * - 空选区：在光标处插入
 * - 非空选区：替换选中内容
 *
 * @param doc 原文档
 * @param from 选区起点
 * @param to 选区终点
 * @param insert 要插入的文本
 * @returns 新文档与光标位置
 */
export function insertTextAtSelection(
  doc: string,
  from: number,
  to: number,
  insert: string,
): InsertTextResult {
  if (!insert) return { text: doc, from, to };

  const rawFrom = Number.isFinite(from) ? from : 0;
  const rawTo = Number.isFinite(to) ? to : rawFrom;
  const safeFrom = Math.max(0, Math.min(rawFrom, doc.length));
  const safeTo = Math.max(safeFrom, Math.min(rawTo, doc.length));

  return {
    text: doc.slice(0, safeFrom) + insert + doc.slice(safeTo),
    from: safeFrom + insert.length,
    to: safeFrom + insert.length,
  };
}

/**
 * 工具栏「插入日期」使用的本地日期格式。
 *
 * 取本地日而非 UTC：用户在晚上写笔记时，插入的应是屏幕上的今天。
 *
 * @param date 日期
 * @returns `YYYY-MM-DD`
 */
export function formatNoteDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
