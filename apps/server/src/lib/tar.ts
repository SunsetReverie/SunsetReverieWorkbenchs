import { createReadStream, createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';

/**
 * 最小 tar 读写器（ustar 格式）+ gzip。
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

/* ==================== 读取 ==================== */

/** 读出的归档条目 */
export interface TarReadEntry {
  /** 归档内路径（已把 prefix 与 name 拼回完整路径） */
  name: string;
  /** 字节数（目录为 0） */
  size: number;
  /** 修改时间（Unix 毫秒） */
  mtime: number;
  /** 条目类型 */
  type: 'file' | 'directory';
  /** 文件内容（目录为空 Buffer） */
  content: Buffer;
}

/**
 * 解析八进制字段（导出供其他读取实现复用，也被单测直接覆盖）。
 *
 * tar 的历史实现把数字写成「八进制 + NUL」，字段长度各有不同，
 * 且有些实现（GNU）会在高位用 base-256 扩展。这里只接受标准八进制：
 * 遇到不认识的写法**直接报错**，而不是当成 0 ——
 * 静默当成 0 的后果是「文件长度为 0」，恢复出来是一个空库，
 * 而那是所有失败方式里最不容易被发现的一种。
 *
 * @param field 定长字段
 * @param label 出错时用于提示的字段名
 * @returns 解析出的数值
 * @throws Error 字段不是合法的八进制
 */
export function parseOctalField(field: Buffer, label: string): number {
  const text = field.toString('ascii').replace(/\0/g, ' ').trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) {
    throw new Error(`tar 头部字段「${label}」不是合法的八进制：${JSON.stringify(text)}`);
  }
  return Number.parseInt(text, 8);
}

/**
 * 校验一个头部块的校验和。
 *
 * ustar 规定的算法：把校验和字段本身当成 8 个空格，其余字节求和。
 * 校验不过说明这个包在传输或存储过程中坏了 —— 必须在**解压之前**
 * 就拦住，而不是等写出半个库再发现。
 *
 * @param header 512 字节头部
 * @returns 校验是否通过
 */
function verifyChecksum(header: Buffer): boolean {
  const stored = parseOctalField(header.subarray(148, 156), 'checksum');
  let sum = 0;

  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0);
  }

  return sum === stored;
}

/**
 * 判断一个块是否为全零。
 *
 * @param block 512 字节块
 * @returns 是否全零
 */
function isZeroBlock(block: Buffer): boolean {
  for (let index = 0; index < BLOCK; index += 1) {
    if (block[index] !== 0) return false;
  }
  return true;
}

/**
 * 解析一个 tar 头部块。
 *
 * @param header 512 字节头部
 * @returns 条目元信息
 * @throws Error 校验和不符或格式不被支持
 */
function parseHeader(header: Buffer): Omit<TarReadEntry, 'content'> {
  if (!verifyChecksum(header)) {
    throw new Error('tar 头部校验和不符：备份包已损坏');
  }

  const filePart = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
  const prefixPart = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
  // 写入端超过 100 字节的路径会拆成 prefix + name，读的时候必须拼回去，
  // 否则长路径的附件会被解压到一个被截断的名字上
  const name = prefixPart ? `${prefixPart}/${filePart}` : filePart;

  const rawType = String.fromCharCode(header[156] ?? 0);
  const type: TarReadEntry['type'] = rawType === '5' ? 'directory' : 'file';

  return {
    name,
    size: parseOctalField(header.subarray(124, 136), 'size'),
    mtime: parseOctalField(header.subarray(136, 148), 'mtime') * 1000,
    type,
  };
}

/**
 * 判断归档内的路径是否可以安全解压。
 *
 * ## 为什么必须查
 *
 * tar 的条目名可以是任意字符串，包括 `../../../etc/passwd` 或 `/etc/passwd`。
 * 若把 `resolve(destDir, entry.name)` 的结果直接写盘，一个被篡改过的备份包
 * 就能往数据目录之外写文件 —— 而恢复备份这个动作本身，用户是**完全信任**的
 * （他正因为担心数据才去恢复），这是最不该出问题的地方。
 *
 * 判定口径：路径必须非空、不是绝对路径、不含盘符，且归一化之后
 * 仍在目标目录内。
 *
 * @param name 归档内路径
 * @returns 是否可以安全解压
 */
export function isSafeEntryPath(name: string): boolean {
  if (!name || name.startsWith('/') || name.startsWith('\\')) return false;
  // Windows 盘符（C:\…）与 UNC 路径
  if (/^[A-Za-z]:/.test(name)) return false;

  return !name.split('/').includes('..');
}

/**
 * 流式读取一个 `.tar.gz` 归档。
 *
 * ## 为什么是流式
 *
 * 附件单个可达 200 MB，整个包会更大。一次性 `gunzipSync(readFile())`
 * 会把整包解进内存 —— 而恢复恰恰是「磁盘紧张、内存也不宽裕」时才做的事。
 * 这里用 `createGunzip()` 边解压边解析，峰值内存只有一个条目的大小。
 *
 * ## 条目逐个产出
 *
 * 每个条目都带着完整内容产出，因此**峰值内存 = 最大的那个文件**。
 * 对「附件上限 200 MB」这个前提是可以接受的；若将来上限提高，
 * 这里要改成按块产出。
 *
 * @param archivePath 归档文件绝对路径
 * @yields 归档条目（按归档内顺序）
 * @throws Error 包损坏、路径不安全或格式不支持
 */
export async function* readTarGz(archivePath: string): AsyncGenerator<TarReadEntry> {
  const stream = createReadStream(archivePath).pipe(createGunzip());

  /** 尚未消费的字节 */
  let pending = Buffer.alloc(0);
  /** 当前条目的元信息（头部已解析、内容未读齐） */
  let current: Omit<TarReadEntry, 'content'> | null = null;
  /** 当前条目读完之后还要跳过的补齐字节数 */
  let paddingLeft = 0;

  for await (const chunk of stream) {
    pending = pending.length === 0 ? Buffer.from(chunk) : Buffer.concat([pending, chunk]);

    for (;;) {
      // ---- 先跳过上一个条目的补齐字节 ----
      if (paddingLeft > 0) {
        const skip = Math.min(paddingLeft, pending.length);
        paddingLeft -= skip;
        pending = pending.subarray(skip);
        if (paddingLeft > 0) break;
      }

      if (current === null) {
        if (pending.length < BLOCK) break;

        const header = pending.subarray(0, BLOCK);
        // 结束标记：全零块（写入端写两个，但读到一个就可以收尾）
        if (isZeroBlock(header)) return;

        current = parseHeader(header);
        pending = pending.subarray(BLOCK);

        // 目录条目没有数据，直接产出
        if (current.type === 'directory') {
          yield { ...current, content: Buffer.alloc(0) };
          current = null;
          continue;
        }

        if (!isSafeEntryPath(current.name)) {
          throw new Error(`备份包含不安全的路径，已中止：${current.name}`);
        }
        continue;
      }

      // ---- 读文件内容 ----
      if (pending.length < current.size) break;

      const content = Buffer.from(pending.subarray(0, current.size));
      pending = pending.subarray(current.size);

      paddingLeft = (BLOCK - (current.size % BLOCK)) % BLOCK;

      yield { ...current, content };
      current = null;
    }
  }

  // 数据在读完之前就断了：缺失结束标记，说明包被截断
  throw new Error('备份包不完整（没有读到结束标记），可能在传输中被截断');
}
