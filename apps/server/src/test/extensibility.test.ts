import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MODULE_ENTRIES,
  NAV_ENTRY_KEYS,
  QUICK_ENTRY_KEYS,
  SettingsSchema,
  TOOL_KEYS,
  TOOL_META,
} from '@workbench/shared';

/**
 * 跨层一致性回归线。
 *
 * 新增功能时最容易漏的是「某一层加好了，另一层忘了注册」：
 * 菜单有了但路由没有、快捷入口有了但偏好默认值没有、路由文件写了但总入口没注册。
 *
 * 现在「有哪些模块 / 工具」以 shared 注册表为运行时真源，
 * 测试直接导入元数据比较，不再用正则去猜源码里有没有出现某个字面量。
 * 仍只做静态读取与集合比较，不启动服务、不碰真实数据。
 */

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

function source(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8');
}

const navModules = MODULE_ENTRIES.flatMap((entry) =>
  entry.navKey ? [{ key: entry.navKey, to: entry.to }] : [],
);
const quickModules = MODULE_ENTRIES.flatMap((entry) =>
  entry.quickKey ? [{ key: entry.quickKey, to: entry.quickTo ?? entry.to }] : [],
);

const routerPaths = [...source('apps/web/src/router/index.ts').matchAll(/path: '([^']+)'/g)].map(
  (match) => match[1] ?? '',
);

/** 去掉 query，只比对路由路径本身（如 /notes?new=1 → notes） */
function routePath(to: string): string {
  return (to.split('?')[0] ?? '').replace(/^\//, '');
}

describe('扩展注册一致性', () => {
  it('模块 id 唯一', () => {
    const ids = MODULE_ENTRIES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('侧栏 key 与设置默认值同源', () => {
    const declared = navModules.map((entry) => entry.key);
    expect([...declared].sort()).toEqual([...NAV_ENTRY_KEYS].sort());

    const settings = SettingsSchema.parse({});
    expect(settings['sidebar.navs']).toEqual([...NAV_ENTRY_KEYS]);
  });

  it('快捷入口 key 与设置默认值同源', () => {
    const declared = quickModules.map((entry) => entry.key);
    expect([...declared].sort()).toEqual([...QUICK_ENTRY_KEYS].sort());

    const settings = SettingsSchema.parse({});
    expect(settings['dashboard.quickEntries']).toEqual([...QUICK_ENTRY_KEYS]);
  });

  it('注册表里的侧栏与快捷入口路由都存在', () => {
    expect(navModules).toHaveLength(NAV_ENTRY_KEYS.length);
    expect(quickModules).toHaveLength(QUICK_ENTRY_KEYS.length);

    for (const entry of navModules) {
      expect(routerPaths, `路由表缺少 ${entry.to}`).toContain(routePath(entry.to));
    }
    for (const entry of quickModules) {
      expect(routerPaths, `路由表缺少 ${entry.to}`).toContain(routePath(entry.to));
    }
  });

  it('工具元数据与工具 key 常量同源', () => {
    expect(TOOL_META.map((tool) => tool.key).sort()).toEqual([...TOOL_KEYS].sort());
  });

  it('后端每个路由文件都在总入口注册', () => {
    const routesDir = join(REPO_ROOT, 'apps/server/src/routes');
    const files = readdirSync(routesDir)
      .filter((name) => name.endsWith('.route.ts'))
      .map((name) => name.replace(/\.route\.ts$/, ''));

    const index = source('apps/server/src/routes/index.ts');
    const imported = [...index.matchAll(/from '\.\/([a-z0-9-]+)\.route'/g)].map(
      (match) => match[1] ?? '',
    );
    const registered = [...index.matchAll(/app\.register\(\w+Routes\)/g)].length;

    expect(files.length).toBeGreaterThan(0);
    expect([...imported].sort()).toEqual([...files].sort());
    expect(registered).toBe(files.length);
  });
});
