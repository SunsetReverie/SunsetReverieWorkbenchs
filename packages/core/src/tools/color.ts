/**
 * 颜色转换：HEX / RGB / HSL。
 *
 * ## 两个容易做错的地方
 *
 * 1. **HSL 的 s / l 是百分比，而 h 是角度**。混用 0~1 与 0~100
 *    会让 `hsl(0, 100%, 50%)` 这种标准写法算出一个完全不同的颜色。
 * 2. **色相在环上**。红色既是 0° 也是 360°，转换与差值都要处理环绕 ——
 *    直接减会得到 -350 这种「看起来很大」的结果。
 */

/** RGB 颜色（各通道 0~255，alpha 0~1） */
export interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** HSL 颜色（h 0~360，s/l 0~100） */
export interface Hsl {
  h: number;
  s: number;
  l: number;
  a: number;
}

/** 解析结果 */
export type ColorParseResult = { ok: true; rgb: Rgb } | { ok: false; error: string };

/**
 * 把数值夹到区间内。
 *
 * @param value 数值
 * @param min 下界
 * @param max 上界
 * @returns 夹取后的值
 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 解析颜色文本。
 *
 * 支持 `#rgb` / `#rgba` / `#rrggbb` / `#rrggbbaa`、`rgb()` / `rgba()`、
 * `hsl()` / `hsla()`。**不支持颜色名**（`red`、`rebeccapurple`）——
 * 那需要一张上百条的表，而只支持其中二十来条反而更容易让人困惑。
 *
 * @param input 颜色文本
 * @returns 解析结果
 */
export function parseColor(input: string): ColorParseResult {
  const text = input.trim().toLowerCase();
  if (!text) return { ok: false, error: '请输入颜色' };

  // ---- HEX ----
  const hex = /^#?([0-9a-f]{3,8})$/.exec(text);
  if (hex?.[1]) {
    const digits = hex[1];
    const expand = (part: string): number =>
      Number.parseInt(part.length === 1 ? part + part : part, 16);

    if (digits.length === 3 || digits.length === 4) {
      return {
        ok: true,
        rgb: {
          r: expand(digits[0] as string),
          g: expand(digits[1] as string),
          b: expand(digits[2] as string),
          a: digits.length === 4 ? expand(digits[3] as string) / 255 : 1,
        },
      };
    }

    if (digits.length === 6 || digits.length === 8) {
      return {
        ok: true,
        rgb: {
          r: expand(digits.slice(0, 2)),
          g: expand(digits.slice(2, 4)),
          b: expand(digits.slice(4, 6)),
          a: digits.length === 8 ? expand(digits.slice(6, 8)) / 255 : 1,
        },
      };
    }

    return { ok: false, error: '十六进制颜色只能是 3 / 4 / 6 / 8 位' };
  }

  // ---- rgb() / rgba() ----
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text);
  if (rgb?.[1]) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) {
      return { ok: false, error: 'rgb() 需要 3 或 4 个数值' };
    }

    const channels = parts.slice(0, 3).map((part) => Number.parseFloat(part));
    if (channels.some((value) => !Number.isFinite(value))) {
      return { ok: false, error: 'rgb() 的通道值不是数字' };
    }

    const alpha = parts[3] === undefined ? 1 : Number.parseFloat(parts[3]);
    return {
      ok: true,
      rgb: {
        // 通道允许写成小数（CSS 支持），这里四舍五入到整数；
        // 越界值夹取而不是报错 —— `rgb(300, 0, 0)` 在 CSS 里是合法的红色
        r: clamp(Math.round(channels[0] as number), 0, 255),
        g: clamp(Math.round(channels[1] as number), 0, 255),
        b: clamp(Math.round(channels[2] as number), 0, 255),
        a: Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1,
      },
    };
  }

  // ---- hsl() / hsla() ----
  const hsl = /^hsla?\(([^)]+)\)$/.exec(text);
  if (hsl?.[1]) {
    const parts = hsl[1].split(/[,\s/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) {
      return { ok: false, error: 'hsl() 需要 3 或 4 个数值' };
    }

    const hue = Number.parseFloat((parts[0] as string).replace('deg', ''));
    const saturation = Number.parseFloat(parts[1] as string);
    const lightness = Number.parseFloat(parts[2] as string);
    if (![hue, saturation, lightness].every(Number.isFinite)) {
      return { ok: false, error: 'hsl() 的数值不合法' };
    }

    const alpha = parts[3] === undefined ? 1 : Number.parseFloat(parts[3]);

    return {
      ok: true,
      rgb: hslToRgb({
        h: hue,
        s: saturation,
        l: lightness,
        a: Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1,
      }),
    };
  }

  return { ok: false, error: '无法识别的颜色格式（支持 #hex、rgb()、hsl()）' };
}

/**
 * RGB → HEX。
 *
 * @param rgb RGB 颜色
 * @param withAlpha 是否带上 alpha（8 位）
 * @returns `#rrggbb` 或 `#rrggbbaa`
 */
export function rgbToHex(rgb: Rgb, withAlpha = false): string {
  const part = (value: number): string =>
    clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');

  const base = `#${part(rgb.r)}${part(rgb.g)}${part(rgb.b)}`;
  if (!withAlpha || rgb.a >= 1) return base;

  return `${base}${part(rgb.a * 255)}`;
}

/**
 * RGB → HSL。
 *
 * @param rgb RGB 颜色
 * @returns HSL 颜色（s/l 为百分比）
 */
export function rgbToHsl(rgb: Rgb): Hsl {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  const lightness = (max + min) / 2;
  let hue = 0;
  let saturation = 0;

  if (delta !== 0) {
    // 分母可能为 0（纯黑 / 纯白），此时色相与饱和度都无意义，保持 0
    saturation = delta / (1 - Math.abs(2 * lightness - 1));

    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;

    hue *= 60;
    // 色相在环上：负值要绕回 360 那一侧
    if (hue < 0) hue += 360;
  }

  return {
    h: Math.round(hue),
    s: Math.round(saturation * 100),
    l: Math.round(lightness * 100),
    a: rgb.a,
  };
}

/**
 * HSL → RGB。
 *
 * @param hsl HSL 颜色（s/l 为百分比）
 * @returns RGB 颜色
 */
export function hslToRgb(hsl: Hsl): Rgb {
  // 色相先绕回 [0, 360)：`hsl(720, …)` 与 `hsl(0, …)` 是同一个颜色
  const hue = ((hsl.h % 360) + 360) % 360;
  const saturation = clamp(hsl.s, 0, 100) / 100;
  const lightness = clamp(hsl.l, 0, 100) / 100;

  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const secondary = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const offset = lightness - chroma / 2;

  const sector = Math.floor(hue / 60) % 6;
  const table: Array<[number, number, number]> = [
    [chroma, secondary, 0],
    [secondary, chroma, 0],
    [0, chroma, secondary],
    [0, secondary, chroma],
    [secondary, 0, chroma],
    [chroma, 0, secondary],
  ];

  const [r, g, b] = table[sector] as [number, number, number];

  return {
    r: Math.round((r + offset) * 255),
    g: Math.round((g + offset) * 255),
    b: Math.round((b + offset) * 255),
    a: clamp(hsl.a, 0, 1),
  };
}

/** 一种颜色的各种表示 */
export interface ColorView {
  rgb: Rgb;
  hsl: Hsl;
  hex: string;
  hexWithAlpha: string;
  /** `rgb(r, g, b)` 或 `rgba(r, g, b, a)` */
  rgbText: string;
  /** `hsl(h, s%, l%)` 或 `hsla(h, s%, l%, a)` */
  hslText: string;
}

/**
 * 解析并展开成各种表示。
 *
 * @param input 颜色文本
 * @returns 各种表示；无法解析时给出错误
 */
export function describeColor(
  input: string,
): { ok: true; view: ColorView } | { ok: false; error: string } {
  const parsed = parseColor(input);
  if (!parsed.ok) return parsed;

  const { rgb } = parsed;
  const hsl = rgbToHsl(rgb);
  const hasAlpha = rgb.a < 1;

  return {
    ok: true,
    view: {
      rgb,
      hsl,
      hex: rgbToHex(rgb),
      hexWithAlpha: rgbToHex(rgb, true),
      rgbText: hasAlpha
        ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${round(rgb.a)})`
        : `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`,
      hslText: hasAlpha
        ? `hsla(${hsl.h}, ${hsl.s}%, ${hsl.l}%, ${round(rgb.a)})`
        : `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`,
    },
  };
}

/**
 * 去掉浮点数末尾的噪声。
 *
 * @param value 数值
 * @returns 最多两位小数
 */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 判断一个背景色上更适合黑字还是白字。
 *
 * 按 WCAG 的相对亮度公式算对比度，取对比度更高的那个。
 * 用途是「自动给色卡选一个能看清的标签颜色」——
 * 直接用亮度阈值会在中亮度色（比如 50% 灰）上翻车。
 *
 * @param rgb 背景色
 * @returns 建议的前景色
 */
export function readableTextColor(rgb: Rgb): '#000000' | '#ffffff' {
  const channel = (value: number): number => {
    const normalized = clamp(value, 0, 255) / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  };

  const luminance = 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);

  // (L + 0.05) / 0.05 与 1.05 / (L + 0.05) 的交点在 L ≈ 0.179
  return luminance > 0.179 ? '#000000' : '#ffffff';
}
