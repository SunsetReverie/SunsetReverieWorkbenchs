/**
 * 标签选择器的规则。
 *
 * ## 这个文件要解决的问题：**重复标签**
 *
 * 服务端对标签名有唯一约束，但那是 SQLite 默认的**区分大小写**比较，
 * 而且只比 `trim` 之后的精确值。于是：
 *
 * ```
 * 已有标签：工作
 * 用户输入：工作        → 服务端会拒绝（重名）
 * 用户输入：Work 而库里已有 work → 服务端**不会**拒绝，于是多出一个
 *                      只在大小写上不同的标签
 * ```
 *
 * 后一种更麻烦：界面上两个标签**看起来一模一样**，用户会以为界面坏了。
 * 唯一约束挡不住它，因为它确实不是「同名」。
 *
 * 因此选择器的判定比服务端**更宽**：大小写不敏感 + 去掉首尾空白。
 * 判定宽不会造成数据问题（宽判定只会让「复用已有」代替「新建」，
 * 而服务端永远接受复用），却能把上面那类近重复挡在界面之外。
 *
 * ## 为什么不改服务端
 *
 * 让服务端也做大小写不敏感的唯一性，需要动索引与排序规则（`COLLATE NOCASE`），
 * 那是数据模型层面的决定，且会让「重名」的语义在 API 契约里发生变化
 * （现有契约与测试都写着精确匹配）。界面这一层先兜住，
 * 等真的需要跨设备合并标签时再谈。
 */

/** 参与匹配的最小标签形状 */
export interface TagLike {
  id: string;
  name: string;
}

/** 候选过滤选项 */
export interface FilterTagOptions<T extends TagLike> {
  /** 用户输入的搜索词 */
  query: string;
  /** 要排除的标签 id（通常是**已挂在当前实体上**的那些） */
  excludeIds?: readonly string[];
  /** 候选来源（已按想要的默认顺序排好，通常是使用次数倒序） */
  tags: readonly T[];
}

/**
 * 归一化标签名，**仅用于比较**。
 *
 * 不要用它去写库：服务端只做 `trim`，这里还做了大小写折叠。
 * 两者的差异是刻意的（见文件头），但写入时必须用原始值 ——
 * 否则用户输入的 `MacBook` 会被存成 `macbook`。
 *
 * @param name 原始标签名
 * @returns 用于比较的归一化值
 */
export function normalizeTagName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * 按名称找已有标签（大小写不敏感、忽略首尾空白）。
 *
 * @param tags 现有标签
 * @param name 待查名称
 * @returns 命中的标签；没有则为 null
 */
export function findTagByName<T extends TagLike>(tags: readonly T[], name: string): T | null {
  const target = normalizeTagName(name);
  if (!target) return null;

  return tags.find((tag) => normalizeTagName(tag.name) === target) ?? null;
}

/**
 * 过滤出下拉里要展示的候选标签。
 *
 * 规则：
 * - 已挂上的标签**不出现**在候选里（它们在输入框上方有自己的位置，
 *   再列一遍会让人分不清「已选」与「可选」）
 * - 空搜索词返回全部候选，顺序保持传入顺序（服务端已按使用次数倒序）
 * - 有搜索词时**前缀命中排在前面**，其余按原顺序跟在后面
 *
 * 前缀优先是有实际意义的：输入「工」时，「工作」应当排在「实验工作台」前面。
 * 单纯按包含匹配会把更相关的挤到后面。
 *
 * @param options 过滤选项
 * @returns 候选标签
 */
export function filterTagCandidates<T extends TagLike>(options: FilterTagOptions<T>): T[] {
  const { query, tags } = options;
  const excluded = new Set(options.excludeIds ?? []);
  const available = tags.filter((tag) => !excluded.has(tag.id));

  const keyword = normalizeTagName(query);
  if (!keyword) return available;

  const prefixHits: T[] = [];
  const otherHits: T[] = [];

  for (const tag of available) {
    const name = normalizeTagName(tag.name);
    if (!name.includes(keyword)) continue;

    if (name.startsWith(keyword)) prefixHits.push(tag);
    else otherHits.push(tag);
  }

  return [...prefixHits, ...otherHits];
}

/**
 * 是否应该提供「新建标签」这一项。
 *
 * 判断依据是**归一化后没有命中**，与服务端的精确匹配相比更宽 ——
 * 这正是为了不让用户撞上「大小写不同所以不算重名」的坑。
 *
 * @param tags 现有标签（全量，不是过滤后的候选）
 * @param query 用户输入
 * @returns 是否提供新建
 */
export function shouldOfferCreateTag<T extends TagLike>(
  tags: readonly T[],
  query: string,
): boolean {
  const name = normalizeTagName(query);
  if (!name) return false;

  return findTagByName(tags, query) === null;
}
