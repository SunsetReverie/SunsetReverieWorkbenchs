import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getEnv } from '../config/env';

/**
 * 附件落盘。
 *
 * 这个文件是**全项目唯一会按「外部输入决定的路径」写盘的地方**，
 * 因此每一处路径拼接都必须是「由我们生成、不含任何用户输入」的。
 * 用户提供的原始文件名只进数据库与展示层，永远不参与路径计算。
 *
 * 对应 docs/工程规范与交付.md §5 第 4~6 条。
 */

/** 单文件上限：200 MB（与接口文档一致） */
export const MAX_FILE_BYTES = 200 * 1024 * 1024;

/** 用于类型嗅探的文件头长度 */
export const HEAD_BYTES = 512;

/** 临时文件目录名（位于 uploads 内，保证与正式目录同文件系统） */
const TEMP_DIR = '.tmp';

/** 上传根目录（绝对路径） */
export function uploadsRoot(): string {
  return resolve(join(getEnv().DATA_DIR, 'uploads'));
}

/**
 * 把「相对路径」解析成绝对路径，并确保结果仍在 uploads 内。
 *
 * 这是**读取路径的唯一入口**。落盘路径本来就是我们自己生成的，
 * 但数据库可能被外部工具改过、备份可能来自旧版本 ——
 * 所以读取时再校验一次是必要的纵深防御，而不是多余的谨慎。
 *
 * 注意边界判断用的是 `root + sep` 而不是 `root`：
 * 只比较前缀的话，`/data/uploads-evil/x` 会被误判为在 `/data/uploads` 内。
 *
 * @param relative 相对 uploads 的路径（如 `2026/09/xxx.png`）
 * @returns 绝对路径
 * @throws Error 路径逃逸出 uploads（含 NUL 字节或绝对路径）
 */
export function resolveStoragePath(relative: string): string {
  if (!relative || relative.includes('\0')) {
    throw new Error(`非法的存储路径：${JSON.stringify(relative)}`);
  }

  const root = uploadsRoot();
  const absolute = resolve(root, relative);

  if (absolute !== root && !absolute.startsWith(root + sep)) {
    throw new Error(`存储路径越界：${relative}`);
  }

  return absolute;
}

/**
 * 生成落盘相对路径：`YYYY/MM/<id>.<ext>`。
 *
 * 文件名用 id 而非原始名，一举解决三件事：
 * 路径穿越、重名覆盖、以及非 ASCII 文件名在跨平台移动时的编码问题。
 *
 * @param id 文件 id（ULID）
 * @param ext 扩展名（小写、不含点）
 * @param at 时间戳（决定 YYYY/MM 分目录）
 * @returns 相对路径
 */
export function buildStoragePath(id: string, ext: string, at: number): string {
  const date = new Date(at);
  const year = `${date.getFullYear()}`;
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  // ext 已在 core 层校验过白名单，这里再兜一次：只可能是字母数字
  const safeExt = /^[a-z0-9]{1,10}$/.test(ext) ? ext : 'bin';
  return `${year}/${month}/${id}.${safeExt}`;
}

/** 单次保存的结果 */
export interface SavedFile {
  /** 文件头（已读出的前若干字节，供嗅探复用，避免二次读盘） */
  head: Uint8Array;
  /** 字节数 */
  size: number;
  /** sha256 十六进制 */
  checksum: string;
}

/** 保存选项 */
export interface SaveOptions {
  /** 字节上限 */
  maxBytes: number;
  /**
   * 文件头校验。拿到前 `HEAD_BYTES` 字节后调用；
   * **抛错即中止整个写入并清理临时文件**，实现「类型不合格就不落盘 200MB」。
   *
   * @param head 文件头字节
   */
  validateHead: (head: Uint8Array) => void;
}

/**
 * 把上传流写入临时文件（流式，边写边算哈希）。
 *
 * 两个刻意的设计：
 *
 * 1. **先攒够文件头、校验通过后才开始落盘。** 否则一个 200MB 的 `.exe`
 *    会先被完整写到磁盘、再因为类型不符被删掉 —— 白写一遍还可能撑爆磁盘。
 * 2. **写临时文件 + 改名，而不是直接写目标路径。** 目标路径一旦出现，
 *    就代表「这个文件是完整的」。直接写会让中途失败留下一个
 *    长度不对但看起来正常的文件。
 *
 * @param source 上传流
 * @param options 上限与头部校验
 * @returns 临时文件路径与统计信息
 * @throws Error 超过大小上限，或头部校验不通过
 */
export async function saveToTemp(
  source: Readable,
  options: SaveOptions,
): Promise<SavedFile & { tempPath: string }> {
  const tempDir = join(uploadsRoot(), TEMP_DIR);
  await mkdir(tempDir, { recursive: true });

  // 临时文件名同样由随机 id 生成，不掺任何用户输入
  const tempPath = join(
    tempDir,
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.part`,
  );

  const hasher = createHash('sha256');
  let size = 0;
  let validated = false;
  /** 已确认的文件头；`null` 表示流结束时才拿到（文件比 HEAD_BYTES 还小） */
  let headBytes: Uint8Array | null = null;
  let headBuffer: Buffer[] = [];
  let headLength = 0;

  const inspector = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (size + chunk.length > options.maxBytes) {
        callback(new Error(`FILE_TOO_LARGE:${options.maxBytes}`));
        return;
      }

      size += chunk.length;
      hasher.update(chunk);

      if (validated) {
        callback(null, chunk);
        return;
      }

      headBuffer.push(chunk);
      headLength += chunk.length;

      // 头还没攒够就继续攒 —— 期间**一个字节都不落盘**
      if (headLength < HEAD_BYTES) {
        callback();
        return;
      }

      // 复制一份而不是留 subarray 视图：视图会让整个 concat 缓冲区无法回收
      const head = Uint8Array.from(Buffer.concat(headBuffer).subarray(0, HEAD_BYTES));

      try {
        options.validateHead(head);
      } catch (error) {
        callback(error as Error);
        return;
      }

      validated = true;
      headBytes = head;
      // 校验通过，把攒下的内容补写下去
      for (const buffered of headBuffer) this.push(buffered);
      headBuffer = [];
      callback();
    },

    flush(callback) {
      // 文件比 HEAD_BYTES 还小：到这里才有完整的头部
      if (!validated) {
        const head = Uint8Array.from(Buffer.concat(headBuffer));
        try {
          options.validateHead(head);
        } catch (error) {
          callback(error as Error);
          return;
        }
        headBytes = head;
        this.push(head);
      }
      callback();
    },
  });

  try {
    await pipeline(source, inspector, createWriteStream(tempPath));
  } catch (error) {
    // 任何失败都必须清掉临时文件：否则 uploads/.tmp 会被半个文件慢慢堆满
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }

  return {
    tempPath,
    head: headBytes ?? new Uint8Array(0),
    size,
    checksum: hasher.digest('hex'),
  };
}

/**
 * 把临时文件改名到正式位置。
 *
 * `rename` 在同一文件系统内是**原子操作**：要么目标不存在，
 * 要么它已经是一个完整文件，不会出现「写了一半」的中间态。
 *
 * @param tempPath 临时文件绝对路径
 * @param relative 目标相对路径（相对 uploads）
 * @returns 目标绝对路径
 */
export async function commitFile(tempPath: string, relative: string): Promise<string> {
  const target = resolveStoragePath(relative);
  await mkdir(dirname(target), { recursive: true });
  await rename(tempPath, target);
  return target;
}

/**
 * 删除文件（不存在也不报错）。
 *
 * 用于回滚：数据库写入失败时把已落盘的文件删掉，避免留下孤儿文件。
 *
 * @param relative 相对 uploads 的路径
 */
export async function removeStoredFile(relative: string): Promise<void> {
  try {
    await rm(resolveStoragePath(relative), { force: true });
  } catch {
    // 路径非法时同样静默：清理动作不该把主流程带崩
  }
}

/**
 * 取数据库文件大小（存储概览用）。
 *
 * 单独一个函数而不是让调用方拼 `resolveStoragePath('../app.db')`：
 * 数据库**不在 uploads 里**，那条路径会被越界检查正确拒绝，
 * 结果是这个数字永远为 0 —— 一个不会报错、只是永远不对的统计项。
 *
 * 注意 WAL 模式下的数据可能还在 `-wal` 里，因此把两个文件都算上。
 *
 * @returns 字节数
 */
export async function databaseFileSize(): Promise<number> {
  const base = join(getEnv().DATA_DIR, 'app.db');
  const [main, wal] = await Promise.all([
    stat(base).catch(() => null),
    stat(`${base}-wal`).catch(() => null),
  ]);
  return (main?.size ?? 0) + (wal?.size ?? 0);
}

/**
 * 读取文件大小（不存在返回 null）。
 *
 * @param relative 相对 uploads 的路径
 * @returns 字节数
 */
export async function statStoredFile(relative: string): Promise<number | null> {
  try {
    const info = await stat(resolveStoragePath(relative));
    return info.size;
  } catch {
    return null;
  }
}

/**
 * 计算某个目录占用的总字节数（存储概览用）。
 *
 * @param relative 相对 uploads 的目录路径
 * @returns 字节数
 */
export async function directorySize(relative: string): Promise<number> {
  let total = 0;

  const walk = async (absolute: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(absolute, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const child = join(absolute, entry.name);
      if (entry.isDirectory()) {
        await walk(child);
      } else if (entry.isFile()) {
        const info = await stat(child).catch(() => null);
        total += info?.size ?? 0;
      }
    }
  };

  await walk(resolveStoragePath(relative));
  return total;
}
