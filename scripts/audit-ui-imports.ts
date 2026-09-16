import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/**
 * 组件导入审计：找出「模板里用了 `<WbXxx>`，但那支文件没有导入它」的情况。
 *
 * ## 为什么要做这个检查
 *
 * Vue 对**未知元素不报错** —— 写 `<WbCard>` 而忘了导入时，它会被安静地
 * 渲染成一个惰性自定义元素 `<wbcard>`。症状非常隐蔽：
 *
 * - 插槽内容**不渲染**（用具名插槽的卡片会凭空少掉标题栏）
 * - 组件自己的样式全部失效（没有 `.wb-card` 这个类，页面看起来「还行」）
 * - 控制台、类型检查、ESLint 全绿
 *
 * 真实案例：`FilesView` 的「文件夹」卡片漏了 `WbCard` 的导入，
 * 于是那张卡片的标题栏一直不存在，而页面整体看着没什么问题 ——
 * 直到在卡片头里加了一个管理入口（插槽内容），才发现按钮根本不出现。
 * 排查方向一度走偏到「按钮被遮挡」，因为「元素不在 DOM 里」这件事
 * 从界面上完全看不出来。
 *
 * 这与 `audit-css-vars` 是同一类检查：**不报错、DOM 正常、
 * 只在表现上「像没做」**。
 *
 * 判定口径：
 * - 「使用」= 模板里出现 `<WbXxx` / `<SrXxx`（只查自家前缀，不碰 HTML 与三方组件）；
 * - 「声明」= 该文件里出现同名标识符的导入或局部定义（`const` / `function` / `class`）。
 */

/** 参与扫描的目录 */
const ROOTS = ['apps/web/src', 'packages/ui/src'];

/** 只检查自家组件的前缀 */
const PREFIXES = ['Wb', 'Sr'];

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * 递归收集 `.vue` 文件。
 *
 * @param dir 目录绝对路径
 * @returns 文件绝对路径列表
 */
function collectVueFiles(dir: string): string[] {
  const found: string[] = [];

  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;

    const full = join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...collectVueFiles(full));
    else if (entry.endsWith('.vue')) found.push(full);
  }

  return found;
}

/**
 * 取模板片段。
 *
 * @param source 文件内容
 * @returns 模板文本；没有模板时返回空串
 */
function templateOf(source: string): string {
  return source.match(/<template>[\s\S]*<\/template>/)?.[0] ?? '';
}

/**
 * 取本文件里声明过的标识符。
 *
 * 覆盖 `import { A } from`、`import X from`，以及 `const` / `function` / `class`
 * 定义 —— 少数组件是通过 `const Foo = defineAsyncComponent(...)` 引入的。
 *
 * @param source 文件内容
 * @returns 标识符集合
 */
function declaredNames(source: string): Set<string> {
  const names = new Set<string>();

  for (const match of source.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
    for (const raw of match[1].split(',')) {
      const name = raw
        .trim()
        .split(/\s+as\s+/)
        .pop()
        ?.trim();
      if (name) names.add(name);
    }
  }

  for (const match of source.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from/g)) {
    names.add(match[1] as string);
  }

  for (const match of source.matchAll(/\b(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1] as string);
  }

  return names;
}

/** 扫描到的 `./apps/web/src/... → <Xxx>` */
const problems: Array<{ file: string; name: string }> = [];
let scanned = 0;

for (const root of ROOTS) {
  for (const file of collectVueFiles(join(ROOT, root))) {
    const source = readFileSync(file, 'utf8');
    const template = templateOf(source);
    if (!template) continue;

    scanned += 1;
    const declared = declaredNames(source);

    for (const match of template.matchAll(/<([A-Z][\w]*)/g)) {
      const name = match[1] as string;
      if (!PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
      if (!declared.has(name)) problems.push({ file: relative(ROOT, file), name });
    }
  }
}

console.log(`扫描 ${scanned} 个 .vue 文件`);

if (problems.length === 0) {
  console.log('✓ 没有「模板里用了但没导入」的组件');
  process.exit(0);
}

console.log(`\n✗ ${problems.length} 处组件在模板里被使用，但本文件没有导入：`);
for (const { file, name } of problems) {
  console.log(`\n  ${file}`);
  console.log(`      <${name}>`);
}

console.log(
  '\n这些组件会被 Vue 当成未知元素渲染成惰性标签：**不报错**，\n' +
    '但插槽内容不渲染、组件样式全部失效 —— 界面上表现为「这块像没做」。\n' +
    '处理方式：从 @workbench/ui 把它导入即可。\n',
);
process.exit(1);
