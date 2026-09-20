import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LOCAL_CONFIG, loadConfig, normalizeApiOrigin, saveConfig } from './config';

/**
 * 连接配置：地址规范化与容错读取。
 *
 * 两条要求贯穿全部用例：
 * 1. 用户填什么都能得到**明确**的结果（规范化或 null），不允许半合法状态流进应用；
 * 2. 任何读取失败都返回 null 而不是抛错 —— 配置页正是用来修这种情况的。
 */

describe('normalizeApiOrigin', () => {
  it('保留 origin，丢掉路径与查询串', () => {
    expect(normalizeApiOrigin('https://workbench.example.com/dashboard?x=1')).toBe(
      'https://workbench.example.com',
    );
  });

  it('保留端口（本机部署常用）', () => {
    expect(normalizeApiOrigin('http://127.0.0.1:3000/')).toBe('http://127.0.0.1:3000');
  });

  it('多个尾斜杠也一并去掉', () => {
    expect(normalizeApiOrigin('https://a.example.com///')).toBe('https://a.example.com');
  });

  it('前后空白不算内容', () => {
    expect(normalizeApiOrigin('  https://a.example.com  ')).toBe('https://a.example.com');
  });

  it('拒绝非 http(s) 协议', () => {
    expect(normalizeApiOrigin('file:///etc/passwd')).toBeNull();
    expect(normalizeApiOrigin('ftp://example.com')).toBeNull();
    expect(normalizeApiOrigin('app://workbench')).toBeNull();
  });

  it('拒绝空串与缺协议的地址', () => {
    expect(normalizeApiOrigin('')).toBeNull();
    expect(normalizeApiOrigin('   ')).toBeNull();
    expect(normalizeApiOrigin('workbench.example.com')).toBeNull();
  });
});

describe('配置读写', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-desktop-config-'));
  const file = join(dir, 'config.json');

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('文件不存在时返回 null（配置页据此判断首次启动）', () => {
    expect(loadConfig(file)).toBeNull();
  });

  it('远程形态保存后能原样读回', () => {
    saveConfig(file, { mode: 'remote', apiOrigin: 'https://wb.example.com' });
    expect(loadConfig(file)).toEqual({ mode: 'remote', apiOrigin: 'https://wb.example.com' });
  });

  it('本机形态保存后能原样读回（不需要地址）', () => {
    saveConfig(file, LOCAL_CONFIG);
    expect(loadConfig(file)).toEqual({ mode: 'local' });
  });

  it('旧配置（只有 apiOrigin、没有 mode）按远程形态识别', () => {
    // 升级路径：老用户的配置里没有 mode，不能因此把他踢回配置页
    writeFileSync(file, JSON.stringify({ apiOrigin: 'https://wb.example.com' }));
    expect(loadConfig(file)).toEqual({ mode: 'remote', apiOrigin: 'https://wb.example.com' });
  });

  it('mode 无法识别时返回 null（回配置页，而不是猜一个形态）', () => {
    writeFileSync(file, JSON.stringify({ mode: 'something-else' }));
    expect(loadConfig(file)).toBeNull();
  });

  it('内容损坏时返回 null 而不是抛错', () => {
    writeFileSync(file, '{ 这不是 JSON');
    expect(loadConfig(file)).toBeNull();
  });

  it('地址非法时返回 null（脏配置不流进应用）', () => {
    writeFileSync(file, JSON.stringify({ apiOrigin: 'file:///etc/passwd' }));
    expect(loadConfig(file)).toBeNull();
  });

  it('读到带路径的地址时自动收敛为 origin', () => {
    writeFileSync(file, JSON.stringify({ apiOrigin: 'https://wb.example.com/path' }));
    expect(loadConfig(file)?.apiOrigin).toBe('https://wb.example.com');
  });
});
