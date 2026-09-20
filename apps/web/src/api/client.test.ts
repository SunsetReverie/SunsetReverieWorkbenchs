import { afterEach, describe, expect, it } from 'vitest';
import { API_PREFIX } from '@workbench/shared';
import {
  absoluteUrl,
  apiUrl,
  authHeaders,
  configureClientAuth,
  fetchCredentials,
  resolveApiOrigin,
} from './client';

/**
 * API 基址解析。
 *
 * 这三个函数是「前端能连任意后端」的唯一入口（浏览器同源 / 桌面端本地服务 / 桌面端远程）。
 * 两种形态的取值都要钉住，其中**第一条浏览器形态是回归线**：
 * 它不变就意味着 Web 端行为零变化 —— 这是这次改造能进主干的前提。
 */

/** 每个用例后清掉注入，避免用例之间相互影响 */
afterEach(() => {
  delete window.__WORKBENCH_API_ORIGIN__;
});

describe('resolveApiOrigin', () => {
  it('浏览器形态：没有注入时返回空串（请求保持相对路径）', () => {
    expect(resolveApiOrigin()).toBe('');
  });

  it('桌面端形态：返回去掉尾斜杠的注入地址', () => {
    window.__WORKBENCH_API_ORIGIN__ = 'http://127.0.0.1:51234/';
    expect(resolveApiOrigin()).toBe('http://127.0.0.1:51234');
  });

  it('注入空串按「未注入」处理（不回落到奇怪的地址）', () => {
    window.__WORKBENCH_API_ORIGIN__ = '';
    expect(resolveApiOrigin()).toBe('');
  });
});

describe('apiUrl', () => {
  it('浏览器形态：拼出与改造前完全一致的相对路径', () => {
    expect(apiUrl('/notes/1/export')).toBe(`${API_PREFIX}/notes/1/export`);
  });

  it('桌面端形态：拼上远程 origin（含查询串）', () => {
    window.__WORKBENCH_API_ORIGIN__ = 'https://workbench.example.com';
    expect(apiUrl('/stats/export.csv?range=week')).toBe(
      `https://workbench.example.com${API_PREFIX}/stats/export.csv?range=week`,
    );
  });
});

describe('absoluteUrl', () => {
  it('浏览器形态：后端返回的根相对地址原样返回', () => {
    expect(absoluteUrl('/api/v1/auth/avatar?v=1')).toBe('/api/v1/auth/avatar?v=1');
  });

  it('桌面端形态：补上 origin —— 头像这类地址不补就会去请求本机', () => {
    window.__WORKBENCH_API_ORIGIN__ = 'https://workbench.example.com';
    expect(absoluteUrl('/api/v1/auth/avatar?v=1')).toBe(
      'https://workbench.example.com/api/v1/auth/avatar?v=1',
    );
  });

  it('已是完整地址时不动（避免二次拼接）', () => {
    window.__WORKBENCH_API_ORIGIN__ = 'https://workbench.example.com';
    expect(absoluteUrl('https://cdn.example.com/a.png')).toBe('https://cdn.example.com/a.png');
    expect(absoluteUrl('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
  });

  it('null 原样返回', () => {
    expect(absoluteUrl(null)).toBeNull();
  });
});

describe('桌面端凭据注入', () => {
  /** 每个用例后复位，避免污染其它用例（模块级状态） */
  afterEach(() => {
    configureClientAuth({ token: null, desktop: false });
  });

  it('浏览器形态：不附加任何头，且 fetch 需要带上 Cookie', () => {
    expect(authHeaders()).toEqual({});
    expect(fetchCredentials()).toBe('include');
  });

  it('桌面端已登录：附加 Bearer 与 X-Client，且 fetch 必须 omit（跨源带 Cookie 会被浏览器拒绝）', () => {
    configureClientAuth({ token: 'tok-123', desktop: true });
    expect(authHeaders()).toEqual({ Authorization: 'Bearer tok-123', 'X-Client': 'desktop' });
    expect(fetchCredentials()).toBe('omit');
  });

  it('桌面端未登录：仍要带 X-Client —— 否则登录响应不会下发 token', () => {
    configureClientAuth({ token: null, desktop: true });
    expect(authHeaders()).toEqual({ 'X-Client': 'desktop' });
  });
});
