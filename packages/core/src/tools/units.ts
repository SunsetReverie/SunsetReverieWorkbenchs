/**
 * 单位换算：长度 / 重量 / 温度 / 数据量。
 *
 * ## 为什么单位要用「换算函数」而不是「换算比例」
 *
 * 比例写法（`value * ratio`）对绝大多数单位成立，**但对温度不成立**：
 *
 * ```
 * 0 °C = 32 °F        —— 不是 0 × 某个比例
 * 100 °C = 212 °F     —— 差值也不是 100 × 比例
 * ```
 *
 * 因为摄氏与华氏之间是**仿射变换**（先缩放再平移），而不是线性比例。
 * 用比例写的温度换算在 0 点上就是错的 —— 而且 100 °C 恰好能对上
 * （因为 100 × 1.8 = 180，再加 32 正是 212），于是这个 bug 很容易被漏掉。
 *
 * 因此这里统一用「到基准单位的双向函数」表示每个单位：
 * 比例只是它的一个特例（`v => v * k` / `v => v / k`）。
 */

/** 一个单位 */
export interface Unit {
  /** 单位标识 */
  key: string;
  /** 显示名 */
  label: string;
  /** 换算到基准单位 */
  toBase: (value: number) => number;
  /** 从基准单位换算回来 */
  fromBase: (value: number) => number;
}

/**
 * 造一个「按比例」的单位。
 *
 * @param key 单位标识
 * @param label 显示名
 * @param factor 1 个该单位等于多少基准单位
 * @returns 单位定义
 */
function ratio(key: string, label: string, factor: number): Unit {
  return { key, label, toBase: (value) => value * factor, fromBase: (value) => value / factor };
}

/** 一个单位分组 */
export interface UnitGroup {
  key: string;
  label: string;
  /** 基准单位的 key（换算经过它中转） */
  base: string;
  units: Unit[];
}

/** 全部单位分组 */
export const UNIT_GROUPS: readonly UnitGroup[] = [
  {
    key: 'length',
    label: '长度',
    base: 'm',
    units: [
      ratio('mm', '毫米', 0.001),
      ratio('cm', '厘米', 0.01),
      ratio('m', '米', 1),
      ratio('km', '千米', 1000),
      ratio('in', '英寸', 0.0254),
      ratio('ft', '英尺', 0.3048),
      ratio('yd', '码', 0.9144),
      ratio('mi', '英里', 1609.344),
      ratio('nmi', '海里', 1852),
      ratio('li', '里', 500),
      ratio('chi', '尺', 1 / 3),
    ],
  },
  {
    key: 'weight',
    label: '重量',
    base: 'kg',
    units: [
      ratio('mg', '毫克', 1e-6),
      ratio('g', '克', 0.001),
      ratio('kg', '千克', 1),
      ratio('t', '吨', 1000),
      ratio('jin', '斤', 0.5),
      ratio('liang', '两', 0.05),
      ratio('lb', '磅', 0.45359237),
      ratio('oz', '盎司', 0.028349523125),
    ],
  },
  {
    key: 'temperature',
    label: '温度',
    base: 'c',
    units: [
      // ★ 这三个是**仿射**的，不能用 ratio —— 见文件头
      { key: 'c', label: '摄氏度', toBase: (value) => value, fromBase: (value) => value },
      {
        key: 'f',
        label: '华氏度',
        toBase: (value) => ((value - 32) * 5) / 9,
        fromBase: (value) => (value * 9) / 5 + 32,
      },
      {
        key: 'k',
        label: '开尔文',
        toBase: (value) => value - 273.15,
        fromBase: (value) => value + 273.15,
      },
    ],
  },
  {
    key: 'data',
    label: '数据量',
    base: 'b',
    units: [
      // 存储单位用 1024 进制（与文件模块的 formatBytes 口径一致）
      ratio('b', '字节', 1),
      ratio('kb', 'KB', 1024),
      ratio('mb', 'MB', 1024 ** 2),
      ratio('gb', 'GB', 1024 ** 3),
      ratio('tb', 'TB', 1024 ** 4),
    ],
  },
];

/**
 * 按 key 找分组。
 *
 * @param groupKey 分组标识
 * @returns 分组；不存在为 null
 */
export function findUnitGroup(groupKey: string): UnitGroup | null {
  return UNIT_GROUPS.find((group) => group.key === groupKey) ?? null;
}

/** 换算结果 */
export type ConvertResult = { ok: true; value: number } | { ok: false; error: string };

/**
 * 单位换算。
 *
 * 路径是 `from → 基准 → to`，因此每个单位只需要**两个**函数，
 * 而不是 n² 个两两换算关系。
 *
 * @param groupKey 分组标识
 * @param fromKey 源单位
 * @param toKey 目标单位
 * @param value 数值
 * @returns 换算结果
 */
export function convertUnit(
  groupKey: string,
  fromKey: string,
  toKey: string,
  value: number,
): ConvertResult {
  const group = findUnitGroup(groupKey);
  if (!group) return { ok: false, error: '未知的换算分组' };

  if (!Number.isFinite(value)) return { ok: false, error: '请输入数值' };

  const from = group.units.find((unit) => unit.key === fromKey);
  const to = group.units.find((unit) => unit.key === toKey);
  if (!from || !to) return { ok: false, error: '未知的单位' };

  const converted = to.fromBase(from.toBase(value));

  /*
   * 物理量不能为负的做一次下限截断（开尔文、绝对零度以下没有意义）。
   * 温度之外的分组不做这个限制 —— 长度与重量允许负值（表示差值）。
   */
  if (group.key === 'temperature' && to.key === 'k' && converted < 0) {
    return { ok: true, value: 0 };
  }

  return { ok: true, value: converted };
}

/**
 * 把换算结果格式化成可读文本。
 *
 * 关键点是**不丢有效数字**：`0.001 米 → 毫米` 应当显示 `1` 而不是 `0.00`，
 * 而 `1 米 → 千米` 应当是 `0.001` 而不是 `0`。

 * @param value 数值
 * @returns 展示文本
 */
export function formatConverted(value: number): string {
  if (!Number.isFinite(value)) return '—';

  const absolute = Math.abs(value);

  // 极大 / 极小：用指数形式，否则会显示成一长串 0
  if (absolute !== 0 && (absolute >= 1e12 || absolute < 1e-6)) {
    return value.toExponential(4);
  }

  // 保留 6 位有效数字后去掉末尾的 0：既不会把 1 显示成 1.000000，
  // 也不会把 0.001 抹成 0
  return String(Number(value.toPrecision(6)));
}
