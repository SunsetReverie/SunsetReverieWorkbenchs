import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appendDeployHistory,
  compareVersionTags,
  loadDeployHistory,
  parseEnvFile,
  parseServiceCommand,
  pickLatestTag,
  resolveDataDir,
  resolveHealthUrl,
} from '../services/deploy-update';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('服务器自动升级', () => {
  it('按语义版本挑选最新标签', () => {
    expect(pickLatestTag(['v0.9.9', 'v0.10.0', 'v1.0.0-beta.1', 'v0.10.1', 'latest'])).toBe(
      'v0.10.1',
    );
    expect(pickLatestTag(['v1.0.0-beta.2', 'v1.0.0-beta.10'])).toBe('v1.0.0-beta.10');
    expect(pickLatestTag([])).toBeUndefined();
    expect(compareVersionTags('v1.2.3', 'v1.2.3-beta.1')).toBeGreaterThan(0);
    expect(compareVersionTags('v1.2.3', '1.2.3')).toBe(0);
  });

  it('解析 .env 时跳过注释并去掉成对引号', () => {
    const env = parseEnvFile(
      [
        '# 这是注释',
        'HOST="0.0.0.0"',
        "DATA_DIR='/var/lib/workbench'",
        'PORT=3100',
        'NO_EQUALS_SIGN',
      ].join('\n'),
    );

    expect(env).toEqual({
      HOST: '0.0.0.0',
      DATA_DIR: '/var/lib/workbench',
      PORT: '3100',
    });
  });

  it('健康检查地址把监听通配地址换成回环地址', () => {
    expect(resolveHealthUrl({ HOST: '0.0.0.0', PORT: '3100' })).toBe(
      'http://127.0.0.1:3100/api/v1/system/health',
    );
    expect(resolveHealthUrl({ HOST: '::1', PORT: '3000' })).toBe(
      'http://[::1]:3000/api/v1/system/health',
    );
    expect(resolveHealthUrl({ HOST: '127.0.0.1' }, 'https://example.com/health')).toBe(
      'https://example.com/health',
    );
  });

  it('相对数据目录按仓库根解析', () => {
    expect(resolveDataDir('/opt/workbench', { DATA_DIR: './data' })).toBe(
      resolve('/opt/workbench/data'),
    );
    expect(resolveDataDir('/opt/workbench', { DATA_DIR: '/var/lib/workbench' })).toBe(
      resolve('/var/lib/workbench'),
    );
  });

  it('服务管理命令支持显式覆盖', () => {
    expect(parseServiceCommand('  sudo   -n systemctl  stop  workbench ')).toEqual([
      'sudo',
      '-n',
      'systemctl',
      'stop',
      'workbench',
    ]);
    expect(parseServiceCommand('', 'systemctl start workbench')).toEqual([
      'systemctl',
      'start',
      'workbench',
    ]);
    expect(parseServiceCommand('  ')).toEqual([]);
  });

  it('升级历史只保留最近 10 条', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-deploy-'));
    tempDirs.push(dir);

    for (let index = 0; index < 12; index += 1) {
      appendDeployHistory(dir, {
        from: `from-${index}`,
        to: `to-${index}`,
        tag: `v0.0.${index}`,
        at: `2026-01-01T00:00:${String(index).padStart(2, '0')}Z`,
      });
    }

    const history = loadDeployHistory(dir);
    expect(history).toHaveLength(10);
    expect(history[0]?.from).toBe('from-2');
    expect(history.at(-1)?.from).toBe('from-11');
  });

  it('升级历史格式损坏时明确报错', () => {
    const dir = mkdtempSync(join(tmpdir(), 'workbench-deploy-'));
    tempDirs.push(dir);
    writeFileSync(join(dir, 'deploy-history.json'), '{}', 'utf8');

    expect(() => loadDeployHistory(dir)).toThrow(/不是数组/);
  });
});
