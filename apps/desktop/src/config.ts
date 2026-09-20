import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * 桌面端的连接配置。
 *
 * 只有两种形态，且**数据源永远只有一个**（见 PLAN §3.6）：
 * - `local`：桌面端自己起内置服务，数据在本机（离线可用、单机自用）；
 * - `remote`：连接你自己的后台，多台设备共用同一份数据。
 *
 * 配置刻意做得极简（一个 JSON、两个字段），不引 `electron-store` ——
 * 那点读写不值得多一个依赖，何况它还会带进自己的迁移与加密语义。
 */
export interface DesktopConfig {
  /** 运行形态 */
  mode: 'local' | 'remote';
  /** 远程后台地址，如 `https://workbench.example.com`（仅 `remote` 形态） */
  apiOrigin?: string;
}

/** 本机形态的配置（内置服务，无需地址） */
export const LOCAL_CONFIG: DesktopConfig = { mode: 'local' };

/**
 * 规范化用户填写的地址。
 *
 * 只收 http / https：其他协议（`file:`、`ftp:`、自定义协议）在这里没有意义，
 * 放行只会把错误推迟到更难排查的地方。
 *
 * @param raw 用户输入
 * @returns 规范化后的 origin（协议 + 主机 + 端口）；非法时返回 null
 */
export function normalizeApiOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '') return null;

  /**
   * 只保留 origin。
   *
   * 用户很可能顺手粘贴了带路径的地址（比如从浏览器地址栏复制的 `…/dashboard`），
   * 留着它会让后续拼接变成 `…/dashboard/api/v1/…` —— 一个必然 404 的组合，
   * 而报错会指向「接口不存在」，把人往服务端配置上引。
   */
  return url.origin;
}

/**
 * 读取配置文件。
 *
 * 文件不存在或内容损坏时返回 null 而**不抛错**：配置页正是用来修复这种情况的，
 * 在这里失败会让用户连修复的入口都进不去。
 *
 * 兼容早期「只有 `apiOrigin` 一个字段」的配置：那种形态等价于远程模式。
 * 不兼容的后果是升级上来的用户被踢回配置页 —— 而他的地址其实一直是对的，
 * 这种「升级后突然要重新填一遍」的体验最容易被当成 bug。
 *
 * @param filePath 配置文件绝对路径
 * @returns 配置；不存在或非法时返回 null
 */
export function loadConfig(filePath: string): DesktopConfig | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<DesktopConfig>;

    // 旧配置（无 mode）按「有地址即远程」判定
    const mode = parsed.mode ?? (typeof parsed.apiOrigin === 'string' ? 'remote' : undefined);

    if (mode === 'local') return { ...LOCAL_CONFIG };

    if (mode === 'remote') {
      const origin =
        typeof parsed.apiOrigin === 'string' ? normalizeApiOrigin(parsed.apiOrigin) : null;
      return origin === null ? null : { mode: 'remote', apiOrigin: origin };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * 写入配置文件。
 *
 * @param filePath 配置文件绝对路径（父目录会自动创建）
 * @param config 配置
 */
export function saveConfig(filePath: string, config: DesktopConfig): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}
