import { onBeforeUnmount, ref, watch, type Ref } from 'vue';
import { currentAuthToken } from '../api/client';

/**
 * 需要鉴权的图片地址（头像、上传的附件缩略图等）。
 *
 * 为什么不能直接把 URL 交给 `<img :src="url">`：
 *
 * - **浏览器形态**：认证靠 httpOnly Cookie，`<img>` 请求会自动带上，直接给 URL 就行；
 * - **桌面端**：认证靠 `Authorization: Bearer`，而 `<img>` **无法携带自定义请求头** ——
 *   直接给 URL 只会拿到 401，表现就是「图片加载失败」。
 *
 * 所以桌面端先用 `fetch`（带 token）取回二进制，再转成 object URL 交给 `<img>`。
 * 这是「用 header 传凭据」必须付的代价，换来的好处是 token 不落 Cookie、
 * 也就不吃 CSRF。
 *
 * @param source 原始图片地址（响应式；未登录/无头像时为 null）
 * @returns 可直接绑定到 `<img :src>` 的地址；加载中或失败时为 null（组件应回退到字符头像）
 */
export function useAuthedImage(source: Ref<string | null | undefined>): Ref<string | null> {
  const resolved = ref<string | null>(null);

  /** 已创建的 object URL（需要在地址变化与组件卸载时释放） */
  let objectUrl: string | null = null;

  /**
   * 释放上一次的 object URL。
   *
   * 必须手动释放：object URL 会让浏览器一直持有那份二进制，不释放就是内存泄漏
   * —— 而头像这种「改一次换一个 URL」的场景正好会反复触发。
   */
  function release(): void {
    if (objectUrl !== null) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
  }

  /**
   * 加载图片。
   *
   * @param url 原始地址
   */
  async function load(url: string | null | undefined): Promise<void> {
    release();

    if (!url) {
      resolved.value = null;
      return;
    }

    const token = currentAuthToken();

    // 浏览器形态（没有 token）：交给 <img> 直接加载，Cookie 自动带上
    if (token === null) {
      resolved.value = url;
      return;
    }

    try {
      const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) {
        resolved.value = null;
        return;
      }

      objectUrl = URL.createObjectURL(await response.blob());
      resolved.value = objectUrl;
    } catch {
      // 加载失败不该打断界面：置空即可，调用方会回退到字符头像
      resolved.value = null;
    }
  }

  watch(source, (next) => void load(next), { immediate: true });
  onBeforeUnmount(release);

  return resolved;
}
