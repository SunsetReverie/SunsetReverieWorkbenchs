import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

/**
 * 原生模块审计。
 *
 * 背景见 PLAN.md §3.2 与 docs/工程规范与交付.md：
 * 本项目刻意保持「零原生依赖」（no native addons）—— Electron 打包时
 * `.node` 二进制必须按平台重编译并配置 extraResources，是经典的发布坑。
 * 这条原则靠人记忆守不住（`pnpm add xxx` 时没人会去查它有没有原生代码），
 * 所以把它做成脚本，允许接入 CI 与 pre-commit。
 *
 * 判定信号（命中任意一条即算原生）：
 * 1. 包内存在 `.node` 二进制（最直接的证据）；
 * 2. `package.json` 的 `gypfile: true`；
 * 3. `package.json` 的 `binary` 字段（node-pre-gyp 的发布清单）；
 * 4. install 系脚本调用 node-gyp / node-pre-gyp / prebuild-install / cmake-js。
 *
 * 注意**不包括**「携带平台专属可执行文件」的包（如 esbuild 的
 * `@esbuild/darwin-arm64`）：它们是独立的 CLI 二进制而非 Node addon，
 * 不需要重编译，也不会破坏 Electron 打包 —— 把它们误报出来
 * 只会让告警失去可信度，最后被整体忽略。
 */

/**
 * 原生模块白名单：key 为**包名前缀**，value 为豁免理由。
 *
 * 用前缀而不是完整包名：平台子包的命名带平台后缀
 * （`lightningcss-darwin-arm64` / `lightningcss-linux-x64`…），
 * 按完整名写白名单会换台机器就失效。
 * 理由必须写清，否则白名单会变成垃圾场。
 */
const ALLOWLIST: Record<string, string> = {
  '@rolldown/binding-':
    'Vite(rolldown) 构建工具的平台二进制，仅存在于开发期构建流程，不进任何运行时依赖',
  lightningcss: 'Vite 的 CSS 转换器及其平台子包（lightningcss-*），仅开发期使用，不进运行时依赖',
  fsevents:
    'chokidar/Vite 在 macOS 上的文件监听加速（optionalDependency），仅开发期，Electron 中不含',
};

/**
 * 取包名命中的白名单理由（精确或前缀匹配）。
 *
 * @param name 包名
 * @returns 命中的理由；未命中返回 undefined
 */
function allowlistReason(name: string): string | undefined {
  const key = Object.keys(ALLOWLIST).find(
    (candidate) => name === candidate || name.startsWith(candidate),
  );
  return key === undefined ? undefined : ALLOWLIST[key];
}

/** install 系脚本中出现这些工具名，视为会编译原生代码 */
const GYP_TOOL_PATTERN = /node-gyp|node-pre-gyp|prebuild-install|cmake-js|node-gyp-build/i;

/** 可能存放 `.node` 二进制的子目录（全量递归扫描整棵 node_modules 太慢） */
const BINARY_DIRS = ['build', 'prebuilds', 'bin', 'lib', 'src', 'out', 'release'];

/** 一条违规记录 */
interface Violation {
  /** 包名 */
  name: string;
  /** 版本 */
  version: string;
  /** 命中的信号 */
  signals: string[];
  /** 是否在白名单内 */
  allowlisted: boolean;
}

/**
 * 判断路径是否存在（不抛错）。
 *
 * 用 `stat` 而不是 `readdir`：这里既用于判断目录也用于判断文件
 * （`package.json` 是文件，`readdir` 对它永远失败）。
 *
 * @param target 目标路径
 * @returns 是否存在
 */
async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * 在包目录的浅层查找 `.node` 文件。
 *
 * 只查根目录与 `BINARY_DIRS` 一层 —— 真实的 addon 二进制几乎都落在这些位置，
 * 全量递归会让脚本在大型依赖树上慢到没法用。
 *
 * @param packageDir 包目录
 * @returns 是否找到 `.node` 文件
 */
async function hasNodeBinary(packageDir: string): Promise<boolean> {
  const targets = [packageDir, ...BINARY_DIRS.map((dir) => path.join(packageDir, dir))];
  for (const target of targets) {
    let entries;
    try {
      entries = await readdir(target, { withFileTypes: true });
    } catch {
      continue;
    }
    if (entries.some((entry) => entry.isFile() && entry.name.endsWith('.node'))) return true;
  }
  return false;
}

/**
 * 递归收集 node_modules 下所有「包目录」的真实路径。
 *
 * pnpm 的真实包都藏在 `node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>`，
 * 顶层目录只是符号链接 —— 因此必须按 **realpath** 去重，
 * 否则同一个包会被报多次，报告立刻失去可读性。
 *
 * @param dir 当前目录
 * @param out 结果集合
 */
async function findPackageDirs(dir: string, out: Set<string>): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name === '.bin') continue;

    const full = path.join(dir, entry.name);
    const pkgJsonPath = path.join(full, 'package.json');

    if (await exists(pkgJsonPath)) {
      try {
        out.add(await realpath(full));
      } catch {
        // 竞态下符号链接可能已失效，跳过即可
      }
    }

    // 无论当前目录是不是包，都继续深入（嵌套依赖、.pnpm、@scope 中转层）
    await findPackageDirs(full, out);
  }
}

/**
 * 主流程：扫描、判定、报告。
 *
 * @returns 违规（且不在白名单内）的包数量；0 表示通过
 */
async function main(): Promise<number> {
  const nodeModules = path.resolve('node_modules');

  if (!(await exists(nodeModules))) {
    console.log('未找到 node_modules，请先安装依赖。');
    return 0;
  }

  const packageDirs = new Set<string>();
  await findPackageDirs(nodeModules, packageDirs);

  const violations: Violation[] = [];

  for (const dir of packageDirs) {
    let raw: string;
    try {
      raw = await readFile(path.join(dir, 'package.json'), 'utf8');
    } catch {
      continue;
    }

    let pkg: Record<string, unknown> & {
      name?: string;
      version?: string;
      scripts?: Record<string, string>;
    };
    try {
      pkg = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!pkg.name || pkg.name.startsWith('@types/')) continue;

    const signals: string[] = [];

    if (await hasNodeBinary(dir)) signals.push('包含 .node 原生二进制');
    if (pkg.gypfile === true) signals.push('gypfile: true');
    if (pkg.binary !== undefined) signals.push('声明了 binary 字段（node-pre-gyp）');

    for (const hook of ['preinstall', 'install', 'postinstall']) {
      const script = pkg.scripts?.[hook];
      if (script && GYP_TOOL_PATTERN.test(script)) {
        signals.push(`${hook} 脚本调用 node-gyp 系工具`);
      }
    }

    if (signals.length > 0) {
      violations.push({
        name: pkg.name,
        version: pkg.version ?? '?',
        signals,
        allowlisted: allowlistReason(pkg.name) !== undefined,
      });
    }
  }

  const blocked = violations.filter((item) => !item.allowlisted);

  if (violations.length > 0) {
    console.log(`\n扫描 ${packageDirs.size} 个包，发现 ${violations.length} 个含原生代码：\n`);
    for (const item of violations) {
      const mark = item.allowlisted ? '✓ 已豁免' : '✗ 违规';
      console.log(`  ${mark}  ${item.name}@${item.version}`);
      for (const signal of item.signals) console.log(`      - ${signal}`);
      if (item.allowlisted) console.log(`      理由：${allowlistReason(item.name)}`);
    }
  } else {
    console.log(`\n✓ 扫描 ${packageDirs.size} 个包，未发现原生模块。\n`);
  }

  return blocked.length;
}

const blockedCount = await main();
if (blockedCount > 0) {
  console.log(
    `\n存在 ${blockedCount} 个未豁免的原生依赖。` +
      '若是刻意引入的，请在 scripts/audit-native.ts 的 ALLOWLIST 中写明理由。\n',
  );
  process.exit(1);
}
