import type { MultipartFile } from '@fastify/multipart';
import type { Readable } from 'node:stream';
import { AppError } from './errors';
import { ERROR_CODES } from '@workbench/shared';

/**
 * multipart 的公共工具。
 *
 * 抽出来的原因很直接：`drain` 是个**微妙**的东西（见下），
 * 复制第二份之后，两处中迟早只有一处被修。
 */

/**
 * 把流读干净并丢弃。
 *
 * ⚠️ 这**不是**「礼貌性清理」，而是 multipart 解析的硬要求：
 * 每个 part 都必须被消费掉，否则**后面的 part 根本读不到**
 * （`request.parts()` 是一个按序推进的异步迭代器）。
 *
 * 症状很隐蔽：批量上传时「第一个文件失败 → 后面全部丢失」，
 * 而报错指向的是第一个文件，看起来与后面的无关。
 *
 * @param stream 文件流
 */
export async function drain(stream: Readable & { truncated?: boolean }): Promise<void> {
  if (stream.readableEnded || stream.destroyed) return;

  await new Promise<void>((resolve) => {
    stream.on('data', () => undefined);
    stream.on('end', resolve);
    // 'close' 也要兜住：某些中断路径只发 close 不发 end
    stream.on('close', resolve);
    stream.on('error', () => resolve());
    stream.resume();
  });
}

/**
 * 读一个小文本 part 的内容。
 *
 * ## 为什么必须检查 `truncated`
 *
 * `@fastify/multipart` 命中 `limits.fileSize` 时**不抛错**：它把流截断、
 * 置上 `truncated` 标记然后正常结束。因此「读到的内容」会是**被砍掉一半的**，
 * 而调用方毫不知情 —— 对文件上传是存下一个残缺文件，
 * 对文本导入是存下一段被腰斩的正文（而且看起来完全正常）。
 *
 * ## 为什么还要自己判一次长度
 *
 * `limits` 是在**路由**上设的，而这里可能被别处调用。两条都留着：
 * limits 负责早停（不把 2GB 读进内存），这里负责给出一句准确的错误。
 *
 * @param part multipart 的文件部分
 * @param maxBytes 单文件上限（字节）
 * @returns 内容（UTF-8 字节）
 * @throws AppError(FILE_TOO_LARGE) 超过上限
 */
export async function readTextPart(part: MultipartFile, maxBytes: number): Promise<Buffer> {
  const buffer = await part.toBuffer();

  if (part.file.truncated === true || buffer.byteLength > maxBytes) {
    throw new AppError(
      ERROR_CODES.FILE_TOO_LARGE,
      `文件超过 ${Math.round(maxBytes / 1024)} KB 上限`,
    );
  }

  return buffer;
}
