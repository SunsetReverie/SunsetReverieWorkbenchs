/**
 * 生成桌面端图标资源。
 *
 * 为什么不用设计工具导出：图标是**可复现的构建资产**，放进仓库容易随主题微调
 * 一起漂移；而纯 Node 生成（zlib + 手写 PNG）不需要任何原生依赖或图形库 ——
 * 项目「无原生模块」的约束在这里同样适用（详见工程规范 §6 风险表）。
 *
 * 产出（`assets/`）：
 * - `icon.png` 512×512：应用图标（主色渐变圆角方块 + 白色清单标记）
 * - `trayTemplate.png` / `trayTemplate@2x.png`：macOS 托盘**模板图**
 *   （纯黑 + alpha；系统会按菜单栏深浅自动反色，彩色图在深色菜单栏上会糊）
 * - `tray.png` 32×32：Windows / Linux 托盘（彩色）
 *
 * 用法：`node scripts/make-icons.mjs`
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');

/** PNG chunk 需要的 CRC32 查表 */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

/**
 * 计算 CRC32。
 *
 * @param {Buffer} buf 待计算数据
 * @returns {number} 校验值
 */
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/**
 * 组装 PNG 文件。
 *
 * 逐行写 filter 字节 0（None）：图标是平滑渐变，不做行间预测也压得不错，
 * 省掉 filter 选择逻辑。
 *
 * @param {number} width 宽
 * @param {number} height 高
 * @param {Buffer} rgba RGBA 像素（长度 width*height*4）
 * @returns {Buffer} PNG 字节
 */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // 颜色类型：RGBA
  ihdr[10] = 0; // 压缩
  ihdr[11] = 0; // 滤波
  ihdr[12] = 0; // 隔行

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** 主色渐变的三段色（与前端 `--wb-gradient` 同源） */
const GRADIENT = [
  [0x5b, 0x6c, 0xff],
  [0xa8, 0x55, 0xf7],
  [0xec, 0x48, 0x99],
];

/**
 * 取 135° 渐变在某点的颜色。
 *
 * @param {number} x 横坐标（0~1）
 * @param {number} y 纵坐标（0~1）
 * @returns {number[]} RGB
 */
function gradientAt(x, y) {
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  const span = 1 / (GRADIENT.length - 1);
  const index = Math.min(GRADIENT.length - 2, Math.floor(t / span));
  const local = (t - index * span) / span;
  const from = GRADIENT[index];
  const to = GRADIENT[index + 1];
  return from.map((value, i) => Math.round(value + (to[i] - value) * local));
}

/**
 * 圆角矩形的覆盖率（3×3 超采样抗锯齿）。
 *
 * @param {number} x 像素中心横坐标（像素单位）
 * @param {number} y 像素中心纵坐标
 * @param {number} left 矩形左边界
 * @param {number} top 上边界
 * @param {number} right 右边界
 * @param {number} bottom 下边界
 * @param {number} radius 圆角半径
 * @returns {number} 0~1 的覆盖率
 */
function coverage(x, y, left, top, right, bottom, radius) {
  let hits = 0;
  for (let sy = 0; sy < 3; sy += 1) {
    for (let sx = 0; sx < 3; sx += 1) {
      const px = x + (sx - 1) / 3;
      const py = y + (sy - 1) / 3;

      // 到「圆角矩形」的距离：先按内缩矩形算轴向溢出量
      const dx = Math.max(left + radius - px, 0, px - (right - radius));
      const dy = Math.max(top + radius - py, 0, py - (bottom - radius));
      const inside =
        px >= left &&
        px < right &&
        py >= top &&
        py < bottom &&
        dx * dx + dy * dy <= radius * radius;
      if (inside) hits += 1;
    }
  }
  return hits / 9;
}

/**
 * 生成「清单」标记（三条左对齐、长度递减的横线）在某个矩形区域的覆盖率。
 *
 * @param {number} x 像素中心横坐标
 * @param {number} y 像素中心纵坐标
 * @param {{left:number,top:number,right:number,bottom:number,barHeight:number,gap:number,radius:number}} spec 区域与线宽
 * @returns {number} 0~1 的覆盖率
 */
function markCoverage(x, y, spec) {
  const { left, top, right, barHeight, gap, radius } = spec;
  const lengths = [1, 0.68, 0.42];
  for (let i = 0; i < lengths.length; i += 1) {
    const barTop = top + i * (barHeight + gap);
    const barRight = left + (right - left) * lengths[i];
    const value = coverage(x, y, left, barTop, barRight, barTop + barHeight, radius);
    if (value > 0) return value;
  }
  return 0;
}

/**
 * 渲染应用图标（渐变底 + 白色标记）。
 *
 * @param {number} size 边长
 * @returns {Buffer} PNG 字节
 */
function renderAppIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const inset = size * 0.06;
  const radius = size * 0.22;

  // 标记区域（视觉居中，略偏上以符合「上轻下重」的视觉重心）
  const markSpec = {
    left: size * 0.28,
    right: size * 0.72,
    top: size * 0.34,
    barHeight: size * 0.075,
    gap: size * 0.085,
    radius: size * 0.04,
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const cx = x + 0.5;
      const cy = y + 0.5;
      const alpha = coverage(cx, cy, inset, inset, size - inset, size - inset, radius);
      if (alpha <= 0) continue;

      const [r, g, b] = gradientAt(cx / size, cy / size);
      const mark = markCoverage(cx, cy, markSpec);

      // 标记以白色压在渐变上：覆盖率决定混入比例
      const mix = mark * 0.97;
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r + (255 - r) * mix);
      rgba[offset + 1] = Math.round(g + (255 - g) * mix);
      rgba[offset + 2] = Math.round(b + (255 - b) * mix);
      rgba[offset + 3] = Math.round(alpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

/**
 * 渲染托盘模板图（纯黑 + alpha；macOS 会按菜单栏底色自动反色）。
 *
 * @param {number} size 边长
 * @returns {Buffer} PNG 字节
 */
function renderTrayTemplate(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const markSpec = {
    left: size * 0.12,
    right: size * 0.88,
    top: size * 0.22,
    barHeight: size * 0.15,
    gap: size * 0.17,
    radius: size * 0.08,
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const alpha = markCoverage(x + 0.5, y + 0.5, markSpec);
      if (alpha <= 0) continue;
      const offset = (y * size + x) * 4;
      // 模板图只用 alpha 通道表达形状，RGB 必须为纯黑
      rgba[offset + 3] = Math.round(alpha * 255);
    }
  }

  return encodePng(size, size, rgba);
}

mkdirSync(OUT_DIR, { recursive: true });

const outputs = [
  ['icon.png', renderAppIcon(512)],
  ['trayTemplate.png', renderTrayTemplate(18)],
  ['trayTemplate@2x.png', renderTrayTemplate(36)],
  // Windows / Linux 的菜单栏底色不可预知，模板图会在深色任务栏上「隐身」，
  // 因此这两个平台用彩色图标（渐变底 + 白标记，任何底色上都有足够对比）
  ['tray.png', renderAppIcon(32)],
];

for (const [name, data] of outputs) {
  writeFileSync(join(OUT_DIR, name), data);
  console.log(`已生成 ${name}（${data.length} 字节）`);
}
