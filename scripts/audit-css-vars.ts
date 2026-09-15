import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';

/**
 * CSS 变量审计：找出「使用了 `var(--x)` 但从未定义 `--x`」的变量。
 *
 * 为什么要做这个检查 —— 本项目已经为同一类问题付出过三次代价：
 *
 * 1. `class="sidebar wb-glass"` 里的 `wb-glass` 不是真实存在的类 → 侧栏没有背景；
 * 2. 页面写 `var(--content-gap)`（设计稿的变量名），本项目只定义了 Less 的
 *    `@content-gap`，从未暴露成 CSS 变量 → `gap` 声明被浏览器静默丢弃，
 *    所有卡片贴在一起；
 * 3. `backdrop-filter` 的前缀属性对被压缩器合并，标准属性在生产构建里丢失。
 *
 * 三者的共同点：**不报错、DOM 正常、只在视觉上表现为「设计没做」**，
 * 人工排查成本远高于一次脚本扫描。
 *
 * 判定口径：
 * - 「定义」= 源码里出现 `--name:`（CSS/Less 声明，或 JS 内联 style 对象的键 `'--name':`）；
 * - 「使用」= `var(--name)`。
 *
 * ⚠️ 已知的**合法**运行时定义不会被误报：例如 `WbRing` 通过 `:style` 写入
 *    `--wb-ring-size`，这类定义以 JS 对象键的形式存在，脚本会识别。
 */

const ROOTS = ['packages/ui/src', 'packages/ui/styles', 'apps/web/src'];

/** 参与扫描的文件类型 */
const EXT = ['.vue', '.less', '.css', '.ts'];

/** 变量名 → 使用它的文件集合 */
const used = new Map<string, Set<string>>();

/** 已定义的变量名 */
const defined = new Set<string>();

/**
 * 去掉注释，避免「文档注释里提到的变量名」被当成真实定义或使用。
 *
 * 只剥 `/* *\/` 块注释与行注释；行注释跳过包含 `://` 的行（URL）。
 *
 * @param source 原始源码
 * @returns 去注释后的源码
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => (line.includes('://') ? line : line.replace(/\/\/.*$/, '')))
    .join('\n');
}

/**
 * 递归收集待扫描文件。
 *
 * @param dir 目录
 * @param out 结果数组
 */
function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walk(full, out);
    } else if (EXT.some((ext) => name.endsWith(ext))) {
      out.push(full);
    }
  }
}

const files: string[] = [];
for (const root of ROOTS) walk(root, files);

for (const file of files) {
  const source = stripComments(readFileSync(file, 'utf8'));

  // 定义：`--name:`（CSS / Less / 内联 style 对象的键）
  for (const match of source.matchAll(/--([a-z0-9][a-z0-9-]*)\s*:/gi)) {
    defined.add(match[1]);
  }
  // 定义：JS 对象键 `'--name':`（运行时通过 :style 写入的变量）。
  // ⚠️ 与上一条正则不同：这里 `--` 在捕获组**外**。
  //    否则键会带上破折号，与「使用」侧的键对不上，运行时定义的变量全部误报。
  for (const match of source.matchAll(/['"]--([a-z0-9][a-z0-9-]*)['"]\s*:/g)) {
    defined.add(match[1]);
  }

  // 使用：var(--name)。捕获不带前导破折号，与「定义」侧的键保持一致
  for (const match of source.matchAll(/var\(\s*--([a-z0-9][a-z0-9-]*)/gi)) {
    const name = match[1];
    // CSS 自定义属性名不能以 `-` 结尾；出现即说明正则吃进了别的文本
    if (name.endsWith('-')) continue;
    if (!used.has(name)) used.set(name, new Set());
    used.get(name)?.add(file);
  }
}

const missing = [...used.keys()].filter((name) => !defined.has(name));

console.log(`扫描 ${files.length} 个文件 · 使用 ${used.size} 个变量 · 定义 ${defined.size} 个`);

if (missing.length === 0) {
  console.log('✓ 没有「使用了但未定义」的 CSS 变量');
  process.exit(0);
}

console.log(`\n✗ ${missing.length} 个变量被使用但从未定义（声明会被浏览器静默丢弃）：`);
for (const name of missing) {
  console.log(`\n  --${name}`);
  for (const file of used.get(name) ?? []) console.log(`      ${file}`);
}

console.log(
  '\n处理方式：若该变量确实应当存在，在 packages/ui/styles/theme-var.less 定义；\n' +
    '若是笔误（如写成设计稿的变量名），改成项目内的 --wb- 命名。\n',
);
process.exit(1);
