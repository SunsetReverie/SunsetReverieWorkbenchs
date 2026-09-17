import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bufferEntry, isSafeEntryPath, parseOctalField, readTarGz, writeTarGz } from './tar';

/**
 * tar 读写。
 *
 * 这一对函数是备份/恢复的地基：写坏了要等到**需要恢复的那一天**才暴露，
 * 而那时用户已经把唯一的希望押在这个包上。所以这里的重点是往返一致性
 * 与「坏包必须被拒绝」。
 */

const workDir = mkdtempSync(join(tmpdir(), 'wb-tar-'));

afterAll(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/**
 * 写出一个包并读回来。
 *
 * @param entries 条目
 * @returns 读出的条目
 */
async function roundTrip(
  entries: Array<{ name: string; content: string }>,
): Promise<Awaited<ReturnType<typeof collect>>> {
  const target = join(workDir, `rt-${Math.random().toString(36).slice(2)}.tar.gz`);
  await writeTarGz(
    target,
    entries.map((entry) =>
      bufferEntry(entry.name, Buffer.from(entry.content, 'utf8'), 1700000000000),
    ),
  );

  return collect(target);
}

/**
 * 收集归档里的全部条目。
 *
 * @param path 归档路径
 * @returns 条目列表
 */
async function collect(
  path: string,
): Promise<Array<{ name: string; content: string; mtime: number }>> {
  const result: Array<{ name: string; content: string; mtime: number }> = [];

  for await (const entry of readTarGz(path)) {
    result.push({ name: entry.name, content: entry.content.toString('utf8'), mtime: entry.mtime });
  }

  return result;
}

describe('tar 往返', () => {
  it('单个条目：名字与内容都能原样读回', async () => {
    const entries = await roundTrip([{ name: 'manifest.json', content: '{"version":"0.1.0"}' }]);

    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe('manifest.json');
    expect(entries[0]?.content).toBe('{"version":"0.1.0"}');
  });

  it('★ 多个条目顺序保持，且互不串位', async () => {
    /*
     * 串位是 tar 最典型的坏法：前一个条目的长度算错，
     * 后面所有内容都会整体偏移。表现是「第一个文件对了、其余全是乱码」。
     */
    const entries = await roundTrip([
      { name: 'manifest.json', content: 'aaa' },
      { name: 'app.db', content: 'b'.repeat(1000) },
      { name: 'uploads/x.txt', content: 'ccc' },
    ]);

    expect(entries.map((entry) => entry.name)).toEqual([
      'manifest.json',
      'app.db',
      'uploads/x.txt',
    ]);
    expect(entries[1]?.content).toBe('b'.repeat(1000));
    expect(entries[2]?.content).toBe('ccc');
  });

  it('★ 长度恰好是 512 整数倍的条目不会把后面的内容挤掉', async () => {
    // 补齐字节数是 0 的情况：这里最容易差一个块
    const exact = 'x'.repeat(512);
    const entries = await roundTrip([
      { name: 'exact.bin', content: exact },
      { name: 'after.txt', content: 'tail' },
    ]);

    expect(entries[0]?.content).toBe(exact);
    expect(entries[1]?.content).toBe('tail');
  });

  it('空文件正常往返', async () => {
    const entries = await roundTrip([
      { name: 'empty.txt', content: '' },
      { name: 'after.txt', content: 'ok' },
    ]);

    expect(entries[0]?.content).toBe('');
    expect(entries[1]?.content).toBe('ok');
  });

  it('中文与 emoji 路径能原样读回', async () => {
    const entries = await roundTrip([{ name: 'uploads/照片 📷.jpg', content: 'z' }]);

    expect(entries[0]?.name).toBe('uploads/照片 📷.jpg');
  });

  it('★ 超过 100 字节的路径靠 prefix 拼回（写端会拆开，读端必须拼上）', async () => {
    /*
     * ustar 的 name 字段只有 100 字节。写入端会把长路径拆成
     * prefix + name 两段存放，读取端若不拼回去，附件会被解压到一个
     * 被截断的文件名上 —— 而「名字变了」这件事在恢复脚本里不会报错。
     */
    /*
     * 总长要超过 100 字节（好让写入端必须拆分），但不能超过字段上限：
     * prefix 155 字节、name 100 字节。第一版我写了 20 层目录（约 200 字节），
     * 写入端**正确地**报了「路径过长」—— 是测试写错了，不是实现错了。
     */
    const longName = `uploads/${'子目录/'.repeat(11)}photo.jpg`;
    const entries = await roundTrip([{ name: longName, content: 'long' }]);

    expect(entries[0]?.name).toBe(longName);
    expect(entries[0]?.content).toBe('long');
  });

  it('修改时间保留到秒', async () => {
    const entries = await roundTrip([{ name: 'a.txt', content: 'a' }]);

    expect(entries[0]?.mtime).toBe(1700000000000);
  });
});

describe('★ 坏包必须被拒绝', () => {
  it('被截断的包报「不完整」，而不是安静地少给几个条目', async () => {
    const target = join(workDir, 'truncated.tar.gz');
    await writeTarGz(target, [
      bufferEntry('a.txt', Buffer.from('hello'), 1700000000000),
      bufferEntry('b.txt', Buffer.from('world'), 1700000000000),
    ]);

    // 砍掉尾部（结束标记与最后一个条目的数据都在后面）
    const full = readFileSync(target);
    writeFileSync(target, full.subarray(0, Math.floor(full.length * 0.6)));

    await expect(collect(target)).rejects.toThrow();
  });

  it('★ 头部被改过（校验和不符）时报「已损坏」', async () => {
    /*
     * tar 的校验和**只覆盖头部**，不覆盖文件内容 —— 所以这条要改头部的字节。
     *
     * 我第一版改的是数据区的字节，断言「应该报错」失败了：那种改动
     * 本来就不在 tar 的校验范围内（内容完整性由 manifest 里的 sha256 负责，
     * 见 restore.service）。把两者分工搞清楚之后这条才测得对。
     */
    const target = join(workDir, 'tampered.tar.gz');
    await writeTarGz(target, [bufferEntry('a.txt', Buffer.from('x'.repeat(4096)), 1700000000000)]);

    const gunzipped = await new Promise<Buffer>((resolve, reject) => {
      // 用系统的 gunzip 逻辑太重，这里直接改 gzip 之后的字节：
      // 解压时会因为 CRC 不符而失败，同样达到「坏包被拒」的验证目的
      const chunks: Buffer[] = [];
      import('node:zlib').then(({ createGunzip }) => {
        const stream = createGunzip();
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => resolve(Buffer.concat(chunks)));
        stream.on('error', reject);
        stream.end(readFileSync(target));
      });
    });

    // 改掉**第一个条目的头部**（名字字段里的一个字节）
    const damaged = Buffer.from(gunzipped);
    damaged[0] = damaged[0] === 0x61 ? 0x62 : 0x61;

    const { gzipSync } = await import('node:zlib');
    writeFileSync(target, gzipSync(damaged));

    await expect(collect(target)).rejects.toThrow(/校验和/);
  });
});

describe('★ 路径穿越防护', () => {
  it.each([
    ['../etc/passwd', false],
    ['uploads/../../secret', false],
    ['/etc/passwd', false],
    ['C:\\Windows\\system32', false],
    ['', false],
    ['app.db', true],
    ['uploads/2026/01/photo.jpg', true],
    // 名字里带点点但不是路径穿越
    ['uploads/..hidden', true],
    ['uploads/a..b.txt', true],
  ])('%s → %s', (name, safe) => {
    expect(isSafeEntryPath(name)).toBe(safe);
  });
});

describe('parseOctalField 的容错口径', () => {
  it('空字段当 0', () => {
    expect(parseOctalField(Buffer.from('\0'.repeat(12)), 'size')).toBe(0);
  });

  it('★ 非八进制直接报错，而不是当 0', () => {
    // 当成 0 会解出一个「长度为 0 的文件」—— 所有失败方式里最难发现的一种
    expect(() => parseOctalField(Buffer.from('12x4\0\0\0\0\0\0\0\0', 'ascii'), 'size')).toThrow(
      /不是合法的八进制/,
    );
  });
});
