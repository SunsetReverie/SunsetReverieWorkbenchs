import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAssetPath } from './app-protocol';

/**
 * 自定义协议的资源解析。
 *
 * 这是桌面端的**安全边界**：渲染进程能读本地哪些文件，全看这个函数。
 * 因此用例几乎全是攻击形态，而不是「正常路径能解析」这种顺手的断言。
 */

const ROOT = resolve('/tmp/wb-dist');

describe('resolveAssetPath', () => {
  it('普通资源落在 root 之内', () => {
    expect(resolveAssetPath(ROOT, '/assets/app.js')).toBe(join(ROOT, 'assets/app.js'));
  });

  it('根路径映射到 index.html（SPA 入口）', () => {
    expect(resolveAssetPath(ROOT, '/')).toBe(join(ROOT, 'index.html'));
    expect(resolveAssetPath(ROOT, '')).toBe(join(ROOT, 'index.html'));
  });

  it('查询串与 hash 不参与定位', () => {
    expect(resolveAssetPath(ROOT, '/index.html?v=1#top')).toBe(join(ROOT, 'index.html'));
  });

  it('拦截 ../ 穿越', () => {
    expect(resolveAssetPath(ROOT, '/../../etc/passwd')).toBeNull();
    expect(resolveAssetPath(ROOT, '/assets/../../../etc/passwd')).toBeNull();
  });

  it('拦截编码后的穿越（%2e%2e%2f）', () => {
    expect(resolveAssetPath(ROOT, '/%2e%2e%2f%2e%2e%2fetc%2fpasswd')).toBeNull();
  });

  it('拦截反斜杠穿越（Windows 形态）', () => {
    expect(resolveAssetPath(ROOT, '/..\\..\\etc\\passwd')).toBeNull();
  });

  it('前缀相近的兄弟目录不算命中（必须按路径段判断，不能用 startsWith 裸比较）', () => {
    // /tmp/wb-dist-evil 以 /tmp/wb-dist 开头，但它不是 root 的子路径
    expect(resolveAssetPath(ROOT, '/../wb-dist-evil/secret.txt')).toBeNull();
  });

  it('非法编码返回 null 而不是抛错', () => {
    expect(resolveAssetPath(ROOT, '/%E0%A4%A')).toBeNull();
  });
});
