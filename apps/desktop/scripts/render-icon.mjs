/**
 * 从 SVG 源渲染图标资产。
 *
 * electron-builder 只吃 PNG/ICO，而应用图标的可维护源是 `assets/icon.svg`：
 * 之前手写光栅化脚本画的是另一套清单图形，导致安装包图标和源文件不一致。
 * 这里用本机 Chrome / Edge 的无头渲染做转换，不改 SVG 路径：
 * 改图标只需改 SVG，再跑 `pnpm icons`。
 *
 * 输出：
 * - assets/icon.png：512×512 应用图标（透明圆角来自 SVG）
 * - assets/icon.ico：256×256 PNG 压缩 ICO（Windows 安装包与 exe 图标）
 * - assets/tray.png：32×32 Windows / Linux 托盘图标
 * - ../web/public/favicon.png：32×32 浏览器兜底图标
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_DIR = resolve(SCRIPT_DIR, '..');
const ASSETS_DIR = join(DESKTOP_DIR, 'assets');
const WEB_PUBLIC_DIR = resolve(DESKTOP_DIR, '..', 'web', 'public');

const ICON_SVG = join(ASSETS_DIR, 'icon.svg');
const FAVICON_SVG = join(WEB_PUBLIC_DIR, 'favicon.svg');

/** 按优先级找可用的 Chromium 内核浏览器 */
const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  // 本机 Chrome 可能安装损坏；Edge 同样是 Chromium 内核且更常见于 Windows
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter((value) => typeof value === 'string' && value !== '');

const browser = BROWSER_CANDIDATES.find((candidate) => existsSync(candidate));
if (!browser) {
  throw new Error('未找到 Chrome / Edge，请安装浏览器或设置 CHROME_PATH');
}

const tempDir = mkdtempSync(join(tmpdir(), 'wb-icon-'));

/**
 * 用无头浏览器把 SVG 渲染成指定尺寸的 PNG。
 *
 * @param {string} svg SVG 源文件绝对路径
 * @param {number} size 输出边长
 * @param {string} out 输出 PNG 路径
 */
function renderSvg(svg, size, out) {
  const html = join(tempDir, `${basename(out)}-${size}.html`);
  const svgUrl = pathToFileURL(svg).href;
  writeFileSync(
    html,
    `<!doctype html><html><head><style>` +
      `html,body{margin:0;width:${size}px;height:${size}px;overflow:hidden;background:transparent}` +
      `img{display:block;width:${size}px;height:${size}px}` +
      `</style></head><body><img src="${svgUrl}"></body></html>`,
    'utf8',
  );

  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--default-background-color=00000000',
    `--window-size=${size},${size}`,
    `--screenshot=${out}`,
    pathToFileURL(html).href,
  ];

  const run = (headlessFlag) => {
    args[0] = headlessFlag;
    const result = spawnSync(browser, args, { encoding: 'utf8' });
    if (result.status !== 0) {
      console.error(
        result.stderr || result.stdout || result.error?.message || `status ${result.status}`,
      );
    }
    return result;
  };

  let result = run('--headless=new');
  if (result.status !== 0) {
    // 老版本 Edge 不认 --headless=new，退回普通无头模式
    result = run('--headless');
  }
  if (result.status !== 0) throw new Error(`渲染图标失败：${out}`);

  console.log(`已生成 ${out}（${size}×${size}）`);
}

/**
 * 把 PNG 包成单条 256×256 的 ICO。
 * Windows 支持 ICO 内嵌 PNG，比 BMP 条目更小且保留 alpha 圆角。
 *
 * @param {string} png 输入 PNG 路径
 * @param {string} out 输出 ICO 路径
 */
function writeIco(png, out) {
  const data = readFileSync(png);

  // ICONDIR：保留 0 / 类型 1（图标）/ 图片数 1
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);

  // ICONDIRENTRY：宽高 0 表示 256
  const entry = Buffer.alloc(16);
  entry[0] = 0;
  entry[1] = 0;
  entry[2] = 0; // 调色板颜色数（真彩色为 0）
  entry[3] = 0;
  entry.writeUInt16LE(1, 4); // planes
  entry.writeUInt16LE(32, 6); // bit count
  entry.writeUInt32LE(data.length, 8);
  entry.writeUInt32LE(header.length + entry.length, 12);

  writeFileSync(out, Buffer.concat([header, entry, data]));
  console.log(`已生成 ${out}（ICO / 256×256）`);
}

try {
  renderSvg(ICON_SVG, 512, join(ASSETS_DIR, 'icon.png'));
  renderSvg(ICON_SVG, 32, join(ASSETS_DIR, 'tray.png'));
  renderSvg(FAVICON_SVG, 32, join(WEB_PUBLIC_DIR, 'favicon.png'));

  const icoSource = join(tempDir, 'icon-256.png');
  renderSvg(ICON_SVG, 256, icoSource);
  writeIco(icoSource, join(ASSETS_DIR, 'icon.ico'));
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
