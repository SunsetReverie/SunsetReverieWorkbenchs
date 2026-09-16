/**
 * 拖拽排序。
 *
 * ## 这个文件解决的是一个**看不见的**问题：撞位
 *
 * 最直觉的做法是「把可见的这几条重新编号成 0、1、2……」。它在
 * 「列表就是全部」时没问题，而待办列表**始终是筛选 + 分页的**：
 *
 * ```
 * 库里 10 个顶层任务，sortOrder 分别是 1..10
 * 筛选「今天」只显示 3 个：sortOrder = 2、4、7
 * 用户拖动这 3 个 → 若重编号为 0、1、2
 * ```
 *
 * 现在这 3 条与看不见的任务**撞在同一个位次上**。撞位的后果不是报错，
 * 而是排序变成**不确定的**：SQLite 对相同 sortOrder 的行不保证顺序，
 * 于是「清空筛选之后顺序是乱的，刷新一下又换一种乱法」。
 *
 * ## 做法：只调换可见项**已经占据的那些位次**
 *
 * 把可见项的 sortOrder 收集起来升序排好，再按新的顺序**发回给它们**：
 *
 * ```
 * 原值   [2, 4, 7]   →   新顺序 3、1、2   →   2 号拿 2、4 号拿 4、7 号拿 7
 * ```
 *
 * 位次集合没有变化，因此：
 * - 不可能与看不见的任务撞位（那些位次本来就不属于它们）
 * - 看不见的任务之间的相对顺序不受影响
 * - 可见项之间的新顺序完全由用户决定
 *
 * 还有一个附带好处：这些值全都**已经存在**，所以不需要「找空隙」
 * 或引入小数 —— 而 `sortOrder` 在契约里是整数（`z.number().int()`），
 * 用小数会在类型与存储两处都不成立。
 *
 * ## 语义边界（说清楚比含糊好）
 *
 * 拖拽表达的是「在**我能看到的这一批里**，我要它排在这里」。
 * 清空筛选后，被拖动的任务会停在它原来占的那个位次上，
 * 与看不见的任务交错 —— 这是对这个意图最忠实的解释。
 * 前端因此在拖拽时给出提示：**筛选状态下只能调整可见项之间的顺序**。
 */

/** 带排序位的项 */
export interface Sortable {
  id: string;
  sortOrder: number;
}

/**
 * 把数组里的元素从 `from` 移到 `to`。
 *
 * 用「先取出再插入」而不是交换位置：交换会让中间的元素留在原地，
 * 而拖拽的语义是**插入**（其余的依次让位）。
 *
 * @param items 原数组（不会被修改）
 * @param from 源下标
 * @param to 目标下标
 * @returns 新数组；下标越界时原样返回
 */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to) return [...items];
  if (from < 0 || from >= items.length) return [...items];

  // 目标下标夹到合法范围：拖到列表之外时落到首/尾，而不是丢弃这次操作
  const target = Math.max(0, Math.min(items.length - 1, to));

  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return [...items];

  next.splice(target, 0, moved);

  return next;
}

/**
 * 构造拖拽落位后要提交的排序补丁。
 *
 * ## 为什么返回的是「位次集合」
 *
 * 见文件头的说明：**只把可见项已经占据的那些位次重新分配**，
 * 不发明新位次，因此不可能与看不见的任务撞位。
 *
 * ## 为什么把所有项都返回，而不是只返回变化的
 *
 * 只返回变化的项确实更省，但它把「谁变了」这个判断放到了调用方 ——
 * 而判断错了（例如比较的是对象而不是 id）会让某几条静默地保持原值，
 * 症状是「偶尔有一条拖不动」。全量返回的代价是几十行的 UPDATE，
 * 个人规模下可以忽略，换来的是「结果与请求一一对应」。
 *
 * @param items 可见项（**按当前显示顺序**）
 * @param newOrderIds 拖拽后的 id 顺序
 * @returns 排序补丁（按新顺序，位次升序）
 */
export function buildSortPatches(
  items: readonly Sortable[],
  newOrderIds: readonly string[],
): Array<{ id: string; sortOrder: number }> {
  /** 空操作：每项都留在原位 */
  const identity = (): Array<{ id: string; sortOrder: number }> =>
    items.map((item) => ({ id: item.id, sortOrder: item.sortOrder }));

  /*
   * 要求 `newOrderIds` 是 `items` 的一个**完整排列**。
   *
   * 不是排列就返回空操作，而不是「尽力而为地补一补」。
   * 理由：部分重排的语义是含糊的（缺的那条该排在哪？），
   * 而含糊的补位会造出一个**谁也没要求过的顺序** ——
   * 那种 bug 只会表现成「有时候顺序会自己变」。
   * 宁可这一下什么都没发生，也不要把列表搅乱。
   *
   * 三个条件缺一不可：
   * - 长度相等
   * - 每个 id 都在可见项里
   * - id **互不相同** ← 只查前两条会漏掉 `[a, a, b]` 这种：
   *   它的长度对、id 也都存在，于是 `a` 被分配两次而 `c` 一次都没有。
   *   这个漏洞是被测试抓出来的。
   */
  if (newOrderIds.length !== items.length) return identity();
  if (new Set(newOrderIds).size !== items.length) return identity();

  const byId = new Map(items.map((item) => [item.id, item]));
  for (const id of newOrderIds) {
    if (!byId.has(id)) return identity();
  }

  // 可用的位次：可见项原本占据的那些值，升序
  const slots = items.map((item) => item.sortOrder).sort((a, b) => a - b);

  return newOrderIds.map((id, index) => ({
    id,
    // `slots[index]` 一定存在：上面已经确认长度相等且都是合法 id
    sortOrder: slots[index] as number,
  }));
}

/**
 * 把「插入位次」换算成 `moveItem` 的目标下标。
 *
 * ## 差的这一个下标是怎么来的
 *
 * 界面上算出来的是「插到**原来那个数组**的第几位」：
 * 指针落在某一行上半部分，就表示插到那一行之前。
 *
 * 而 `moveItem` 的目标下标是「**把源项拿掉之后**的第几位」——
 * 源项被取走之后，它后面的元素全部前移了一位。因此：
 *
 * ```
 * 数组 [A, B, C]，把 A 拖到 B 与 C 之间
 * 指针看到的插入位次 = 2（插在 C 之前）
 * 但 A 拿掉后数组变成 [B, C]，插在 C 之前是下标 1
 * ```
 *
 * 漏掉这个换算的症状是**往下拖总是多落一位**（拖到 B 与 C 之间，
 * 结果跑到 C 后面去了）—— 而往上拖又完全正常，
 * 于是很容易被当成「手感问题」而不是 bug。
 *
 * @param insertionIndex 原数组里的插入位次（0..length）
 * @param fromIndex 源项下标
 * @returns 传给 `moveItem` 的目标下标
 */
export function toMoveTarget(insertionIndex: number, fromIndex: number): number {
  return insertionIndex > fromIndex ? insertionIndex - 1 : insertionIndex;
}

/**
 * 判断一次拖拽是否真的改变了顺序。
 *
 * 拖动后又放回原位是常见操作（拖起来看看、反悔了），
 * 这时不该发请求，也不该动本地的列表 —— 否则会多一次无意义的写入，
 * 并把 `updatedAt` 刷新一遍。
 *
 * @param from 源下标
 * @param to 目标下标
 * @returns 是否发生了变化
 */
export function isReorderEffective(from: number, to: number): boolean {
  return from !== to && from >= 0 && to >= 0;
}
