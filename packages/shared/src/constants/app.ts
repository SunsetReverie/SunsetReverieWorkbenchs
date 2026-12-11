/**
 * 应用级常量 —— 版本号、展示名与仓库地址的唯一来源。
 *
 * 放在 shared 是为了让 Web「关于」页、桌面端与服务端脚本引用同一份值；
 * 注意 `APP_VERSION` 必须跟根目录及各 package.json 的 version 同步。
 */
export const APP_DISPLAY_NAME = '夕梦工作助手';

/** 当前应用版本（与 package.json 的 version 保持一致） */
export const APP_VERSION = '0.1.0';

const REPO_OWNER = 'SunsetReverie';
const REPO_NAME = 'SunsetReverieWorkbenchs';

/** 项目仓库地址，同时用于检查更新和跳转 Releases */
export const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;

/** 公开只读接口：获取最新 Release，不需要 token */
export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

/**
 * 由 tag 拼出 Release 页面地址。
 *
 * 不直接信任接口返回的 html_url：只接受规范的语义版本 tag，
 * 避免把异常外链交给桌面端打开。
 *
 * @param tag Release tag，如 `v0.2.0`
 * @returns 仓库内的 Release 地址；tag 非法时返回 null
 */
export function releaseUrlForTag(tag: string): string | null {
  const normalized = tag.trim();
  if (!/^v?\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(normalized)) return null;
  return `${REPO_URL}/releases/tag/${encodeURIComponent(normalized)}`;
}

/**
 * 比较 latest 是否比 current 新。
 *
 * 只比较主版本/次版本/补丁三段数字：`/releases/latest` 已排除 prerelease，
 * 预发布后缀不参与排序，避免 `v0.2.0-beta.1` 被当成稳定版更新。
 *
 * @param latest 远端版本 tag
 * @param current 当前版本
 */
export function isNewerVersion(latest: string, current: string): boolean {
  const parse = (value: string): [number, number, number] => {
    const match = value.trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0];
  };

  const [aMajor, aMinor, aPatch] = parse(latest);
  const [bMajor, bMinor, bPatch] = parse(current);
  if (aMajor !== bMajor) return aMajor > bMajor;
  if (aMinor !== bMinor) return aMinor > bMinor;
  return aPatch > bPatch;
}
