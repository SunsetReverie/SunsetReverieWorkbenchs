import { resolve, sep } from 'node:path';

/**
 * 把 `app://` 请求解析为前端产物里的文件路径。
 *
 * ## 为什么必须校验路径穿越
 *
 * 自定义协议是渲染进程读本地文件系统的**唯一入口**。若把请求路径原样拼接，
 * 页面上一个 `<img src="app://workbench/../../../../etc/passwd">` 就能读出任意文件 ——
 * 而渲染进程里跑着 Markdown 渲染、AI 回复等一批处理外部文本的代码，
 * 这条路径会被第一时间拿来试探。所以**解析结果必须落在 root 之内**。
 *
 * ## 为什么单独抽出来
 *
 * 它是这个包里唯一「纯函数且安全关键」的部分：放进主进程就没法单测，
 * 而这类校验最需要的恰恰是边界用例（`..`、编码后的 `..`、前缀相近的兄弟目录）。
 *
 * @param root 前端产物根目录（绝对路径）
 * @param requestPath 请求里的路径部分（可含查询串与 hash）
 * @returns 目标文件绝对路径；越界或编码非法时返回 null
 */
export function resolveAssetPath(root: string, requestPath: string): string | null {
  // 查询串与 hash 不参与文件定位
  const withoutQuery = requestPath.split(/[?#]/)[0] ?? '';

  let decoded: string;
  try {
    // 编码过的穿越同样要拦：%2e%2e%2f 解码之后就是 ../
    decoded = decodeURIComponent(withoutQuery);
  } catch {
    return null; // 非法编码
  }

  // Windows 下反斜杠也是分隔符，一并归一化后再判断
  const relative = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  const target = resolve(root, relative === '' ? 'index.html' : relative);

  // 必须仍在 root 内。加 sep 是为了避免 `/root-evil` 被误判成 `/root` 的子路径
  if (target !== root && !target.startsWith(root + sep)) return null;

  return target;
}
