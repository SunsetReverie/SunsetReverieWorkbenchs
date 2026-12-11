/**
 * 命令面板的纯筛选 / 分组规则。
 *
 * 组件只负责渲染与键盘导航；「输入怎么过滤」「条目怎么分组」放在这里，
 * 这样不挂 Vue 组件环境也能测到分组顺序这类容易回归的行为。
 */

/** 可被关键词过滤的最小条目形状 */
export interface PaletteFilterable {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
}

/**
 * 按关键词过滤条目。
 *
 * 匹配范围：标题、副标题、分组名。空关键词原样返回全部。
 *
 * @param entries 条目
 * @param query 输入词
 * @returns 匹配条目
 */
export function filterPaletteEntries<T extends PaletteFilterable>(
  entries: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;

  return entries.filter((entry) =>
    `${entry.title} ${entry.subtitle ?? ''} ${entry.group}`.toLowerCase().includes(q),
  );
}

/** 分组结果：label 取条目首次出现时的 group，顺序同样按首次出现保留 */
export interface PaletteGrouping<T> {
  label: string;
  items: T[];
}

/**
 * 按 group 顺序分组。
 *
 * 不用 `Object.groupBy` 是为了保持首次出现顺序：跳转永远在操作之前，
 * 搜索结果追加在最后，键盘导航才不会在组间乱跳。
 *
 * @param entries 已排好顺序的条目
 * @returns 分组列表
 */
export function groupPaletteEntries<T extends { group: string }>(
  entries: T[],
): PaletteGrouping<T>[] {
  const groups: PaletteGrouping<T>[] = [];
  const indexByLabel = new Map<string, number>();

  for (const entry of entries) {
    let index = indexByLabel.get(entry.group);
    if (index === undefined) {
      index = groups.length;
      indexByLabel.set(entry.group, index);
      groups.push({ label: entry.group, items: [] });
    }
    const group = groups[index];
    if (group) group.items.push(entry);
  }

  return groups;
}
