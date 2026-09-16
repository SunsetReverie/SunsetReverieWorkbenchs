import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

/**
 * 最小 tar 写入器（ustar 格式）+ gzip。
 *
 * ## 为什么手写而不是引依赖
 *
 * 备份包需要「一个文件、能整包搬走」。Node 没有内置 zip 写入器，
 * 而自己拼 zip 的风险很高：CRC32、中央目录偏移、超 4GB 要 zip64 ——
 * 任何一处算错，产出的都是一个**看起来正常、恢复时才发现是坏的**压缩包。
 * 备份损坏只会在需要它的那一刻才暴露，是最不能出的错。
 *
 * tar 的格式则足够简单且容错（512 字节头 + 512 对齐的数据块，
 * 校验和只是一个字节求和），gzip 由 `node:zlib` 提供。产物是标准的 `.tar.gz`，
 * macOS / Linux / Windows 10+ 都自带 `tar`，恢复时一条命令即可。
 *
 * ## 已知边界
 *
 * ustar 用 11 位八进制表示长度，**单文件上限 8 GB**（超出直接抛错，
 * 不会静默截断）。对本地附件来说足够，且这个上限远高于 `MAX_FILE_BYTES`。
 */

/** tar 的块大小 */
const BLOCK = 512;

/**
 * 归档中的一个条目。
 *
 * 文件内容用「延迟打开」的流而不是先读进内存：
 * 附件单个可达 200 MB，全读进内存会在备份时把进程撑爆。
 */
export interface TarEntry {
  /** 归档内路径（用 `/` 分隔，不含开头的 `/`） */
  name: string;
  /** 字节数 */
  size: number;
  /** 修改时间（Unix 毫秒） */
  mtime: number;
  /** 打开内容流的函数；目录条目不需要 */
  open?: () => Readable;
}

/**
 * 把数字编码成八进制字段（末尾 NUL）。
 *
 * @param value 非负整数
 * @param length 字段总长度（含末尾 NUL）
 * @param label 出错时用于提示的字段名
 * @returns 定长缓冲
 * @throws Error 数值超出该字段能表示的范围
 */
function octalField(value: number, length: number, label: string): Buffer {
  const digits = length - 1;
  const max = 8 ** digits - 1;

  if (value < 0 || value > max) {
    // 静默截断会让「备份包看起来完整但内容是坏的」，必须直接失败
    throw new Error(`${label} 超出 tar 格式上限（${value} > ${max}）`);
  }

  return Buffer.from(`${value.toString(8).padStart(digits, '0')}\0`, 'ascii');
}

/**
 * 计算头部的校验和（POSIX 规定：校验和字段本身按 8 个空格参与计算）。
 *
 * @param header 512 字节头部
 * @returns 8 字节的校验和字段
 */
function checksumField(header: Buffer): Buffer {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    // 148..155 是校验和字段本身，按空格计入
    sum += index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0);
  }
  // 6 位八进制 + NUL + 空格，这是 tar 实现之间唯一通行的写法
  return Buffer.from(`${sum.toString(8).padStart(6, '0')}\0 `, 'ascii');
}

/**
 * 构造一个 ustar 头部。
 *
 * @param name 归档内路径
 * @param size 字节数（目录为 0）
 * @param mtimeMs 修改时间（Unix 毫秒）
 * @returns 512 字节头部
 * @throws Error 路径过长，无法用 prefix + name 表示
 */
function buildHeader(name: string, size: number, mtimeMs: number): Buffer {
  const header = Buffer.alloc(BLOCK);

  // ---- 路径：超过 100 字节时按 `/` 拆成 prefix + name ----
  let filePart = name;
  let prefixPart = '';

  if (Buffer.byteLength(name) > 100) {
    const split = name.lastIndexOf('/', 100);
    if (split <= 0) throw new Error(`归档路径过长：${name}`);

    prefixPart = name.slice(0, split);
    filePart = name.slice(split + 1);

    // 注意要按**字节**判断，中文路径按字符数判断会漏
    if (Buffer.byteLength(filePart) > 100 || Buffer.byteLength(prefixPart) > 155) {
      throw new Error(`归档路径过长：${name}`);
    }
  }

  header.write(filePart, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  octalField(size, 12, '文件大小').copy(header, 124);
  octalField(Math.floor(mtimeMs / 1000), 12, '修改时间').copy(header, 136);

  // 校验和字段先填空格，最后再覆盖
  header.fill(0x20, 148, 156);
  header.write('0', 156, 1, 'ascii'); // typeflag：普通文件
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  header.write(prefixPart, 345, 155, 'utf8');

  checksumField(header).copy(header, 148);
  return header;
}

/**
 * 把条目列表转成 tar 字节流。
 *
 * @param entries 条目列表
 * @yields 512 字节对齐的块
 */
async function* tarStream(entries: readonly TarEntry[]): AsyncGenerator<Buffer> {
  for (const entry of entries) {
    yield buildHeader(entry.name, entry.size, entry.mtime);

    if (!entry.open || entry.size === 0) continue;

    let written = 0;
    for await (const chunk of entry.open()) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      written += buffer.length;
      yield buffer;
    }

    // 头部声明的大小与实际写出的必须一致：不一致会产出结构错乱的包，
    // 而且解压时是「大部分正常、尾部数据错位」这种最难查的症状
    if (written !== entry.size) {
      throw new Error(`条目 ${entry.name} 实际写入 ${written} 字节，与声明的 ${entry.size} 不符`);
    }

    // 数据补齐到 512 的整数倍
    const padding = (BLOCK - (entry.size % BLOCK)) % BLOCK;
    if (padding > 0) yield Buffer.alloc(padding);
  }

  // 归档结束标记：两个全零块
  yield Buffer.alloc(BLOCK * 2);
}

/**
 * 写出一个 `.tar.gz` 归档。
 *
 * @param targetPath 目标文件绝对路径
 * @param entries 条目列表
 */
export async function writeTarGz(targetPath: string, entries: readonly TarEntry[]): Promise<void> {
  await pipeline(
    Readable.from(tarStream(entries)),
    createGzip({ level: 6 }),
    createWriteStream(targetPath),
  );
}

/**
 * 构造一个「读取磁盘上某文件」的归档条目。
 *
 * @param name 归档内路径
 * @param absolutePath 磁盘上的绝对路径
 * @param size 文件字节数
 * @param mtimeMs 修改时间（Unix 毫秒）
 * @returns 归档条目
 */
export function fileEntry(
  name: string,
  absolutePath: string,
  size: number,
  mtimeMs: number,
): TarEntry {
  return { name, size, mtime: mtimeMs, open: () => createReadStream(absolutePath) };
}

/**
 * 构造一个「内容来自内存」的归档条目。
 *
 * @param name 归档内路径
 * @param content 内容
 * @param mtimeMs 修改时间（Unix 毫秒）
 * @returns 归档条目
 */
export function bufferEntry(name: string, content: Buffer, mtimeMs: number): TarEntry {
  return {
    name,
    size: content.length,
    mtime: mtimeMs,
    open: () => Readable.from([content]),
  };
}
