/**
 * HTTP 状态码速查。
 *
 * ## 为什么带上「排查提示」而不只是名称
 *
 * 名称（`Bad Request`）到处都能查到，这个工具的价值在于回答
 * 「接下来该看哪儿」：502 和 504 都出在网关，但一个多半是上游挂了、
 * 另一个多半是上游太慢 —— 只给名称的话，使用者还得再去搜一次。
 *
 * 数据是**静态常量**，没有任何网络请求 —— 与工具箱其它工具一样，
 * 查询不会发出去。
 */

/** 状态码分类（按百位分组） */
export type HttpStatusCategory = 'info' | 'success' | 'redirect' | 'client' | 'server';

/** 分类的显示名（与界面上的筛选按钮一致） */
export const HTTP_STATUS_CATEGORY_LABEL: Record<HttpStatusCategory, string> = {
  info: '信息',
  success: '成功',
  redirect: '重定向',
  client: '客户端错误',
  server: '服务端错误',
};

/** 一条状态码 */
export interface HttpStatusEntry {
  code: number;
  /** 标准名称（与 RFC 一致） */
  name: string;
  /** 一句话说明 + 常见成因或排查方向 */
  summary: string;
}

/**
 * 状态码的分类。
 *
 * @param code 状态码
 * @returns 分类；超出 100~599 返回 null（不硬塞进某个桶里）
 */
export function httpStatusCategoryOf(code: number): HttpStatusCategory | null {
  if (code < 100 || code > 599) return null;

  const group = Math.floor(code / 100);
  if (group === 1) return 'info';
  if (group === 2) return 'success';
  if (group === 3) return 'redirect';
  if (group === 4) return 'client';

  return 'server';
}

/**
 * 状态码表（按码值升序）。
 *
 * 收录 RFC 9110 / 9111 与各扩展 RFC 里注册过的码：常见的那些是
 * 每天都要用的，冷门的（418、451）在排查第三方接口时同样会遇到。
 */
export const HTTP_STATUSES: readonly HttpStatusEntry[] = [
  { code: 100, name: 'Continue', summary: '已收到请求头，客户端可继续发送请求体。' },
  {
    code: 101,
    name: 'Switching Protocols',
    summary: '服务端同意切换协议，常见于升级到 WebSocket。',
  },
  { code: 102, name: 'Processing', summary: '（WebDAV）请求已收到但仍在处理，避免客户端超时。' },
  { code: 103, name: 'Early Hints', summary: '在最终响应前先回送资源预加载提示，用于加速首屏。' },

  { code: 200, name: 'OK', summary: '请求成功，响应体里是结果。' },
  { code: 201, name: 'Created', summary: '资源创建成功，通常伴随 Location 头指向新资源。' },
  {
    code: 202,
    name: 'Accepted',
    summary: '请求已被受理但尚未处理完（异步任务），不等于已经生效。',
  },
  {
    code: 203,
    name: 'Non-Authoritative Information',
    summary: '返回的是经过代理改写的副本，不是源服务器的原始响应。',
  },
  { code: 204, name: 'No Content', summary: '成功但没有响应体，删除或更新接口常用。' },
  { code: 205, name: 'Reset Content', summary: '要求客户端重置表单视图，清空当前输入。' },
  {
    code: 206,
    name: 'Partial Content',
    summary: '范围请求成功，只返回了资源的一部分（断点续传、视频拖动）。',
  },
  { code: 207, name: 'Multi-Status', summary: '（WebDAV）响应体里包含多个子请求各自的处理结果。' },
  {
    code: 208,
    name: 'Already Reported',
    summary: '（WebDAV）该成员已在之前的响应里报告过，避免重复列举。',
  },
  { code: 226, name: 'IM Used', summary: '服务端返回的是经过实例操纵（delta 编码）后的结果。' },

  {
    code: 300,
    name: 'Multiple Choices',
    summary: '有多个可选响应，需客户端自行选择（实际少用）。',
  },
  {
    code: 301,
    name: 'Moved Permanently',
    summary: '资源永久搬家。浏览器会长期缓存该跳转，改错域名时最难回滚的就是它。',
  },
  {
    code: 302,
    name: 'Found',
    summary: '资源临时搬家。POST 后 302 常被浏览器改成 GET，需要用 307 才能保住方法。',
  },
  {
    code: 303,
    name: 'See Other',
    summary: '请用 GET 去访问 Location 指定的地址，常用于 POST 之后的跳转。',
  },
  {
    code: 304,
    name: 'Not Modified',
    summary: '缓存仍然有效（配合 ETag / Last-Modified）。排查缓存不更新时先看这里。',
  },
  { code: 305, name: 'Use Proxy', summary: '已废弃：要求通过指定代理访问，因安全风险不再使用。' },
  {
    code: 307,
    name: 'Temporary Redirect',
    summary: '临时跳转且**保持原请求方法**（POST 仍是 POST）。',
  },
  {
    code: 308,
    name: 'Permanent Redirect',
    summary: '永久跳转且保持原请求方法，是 301 的「不改方法」版本。',
  },

  {
    code: 400,
    name: 'Bad Request',
    summary: '请求本身有问题（参数格式、JSON 语法、必填缺失），先看服务端返回的错误详情。',
  },
  {
    code: 401,
    name: 'Unauthorized',
    summary:
      '未认证：没带凭证或凭证已失效。注意与 403 的区别 —— 401 是「你是谁」，403 是「你不许」。',
  },
  { code: 402, name: 'Payment Required', summary: '预留状态码，少数场景用于表示需要付费。' },
  {
    code: 403,
    name: 'Forbidden',
    summary: '身份已确认但没有权限。与 401 不同，重新登录没有用。',
  },
  {
    code: 404,
    name: 'Not Found',
    summary: '资源不存在或路径写错；也可能是服务端有意隐藏资源是否存在。',
  },
  {
    code: 405,
    name: 'Method Not Allowed',
    summary: '路径存在但不支持该 HTTP 方法，响应的 Allow 头会列出支持的方法。',
  },
  { code: 406, name: 'Not Acceptable', summary: '服务端产不出客户端 Accept 头要求的格式。' },
  { code: 407, name: 'Proxy Authentication Required', summary: '需要先向代理服务器认证。' },
  {
    code: 408,
    name: 'Request Timeout',
    summary: '服务端等请求等超时了，通常是客户端网络慢或连接被挂起。',
  },
  {
    code: 409,
    name: 'Conflict',
    summary: '与资源当前状态冲突，典型场景是并发编辑、重复创建唯一键。',
  },
  {
    code: 410,
    name: 'Gone',
    summary: '资源曾经存在且已被永久删除，与 404 的区别是「确定没有了」。',
  },
  { code: 411, name: 'Length Required', summary: '服务端要求带 Content-Length 头。' },
  {
    code: 412,
    name: 'Precondition Failed',
    summary: 'If-Match / If-Unmodified-Since 等前置条件不满足，乐观锁失败常见。',
  },
  {
    code: 413,
    name: 'Content Too Large',
    summary: '请求体超过服务端限制，先看 nginx 的 client_max_body_size。',
  },
  { code: 414, name: 'URI Too Long', summary: 'URL 太长（多半是把大量参数塞进了查询串）。' },
  {
    code: 415,
    name: 'Unsupported Media Type',
    summary: 'Content-Type 不是服务端支持的，常见于漏设 application/json。',
  },
  { code: 416, name: 'Range Not Satisfiable', summary: '请求的字节范围超出资源大小。' },
  {
    code: 417,
    name: 'Expectation Failed',
    summary: '无法满足 Expect 请求头（如 100-continue）的要求。',
  },
  { code: 418, name: "I'm a teapot", summary: '愚人节玩笑码，也有项目拿它做彩蛋。' },
  {
    code: 421,
    name: 'Misdirected Request',
    summary: '请求被送到了无法响应该域名的服务器（HTTP/2 连接复用场景）。',
  },
  {
    code: 422,
    name: 'Unprocessable Content',
    summary: '语法正确但语义校验不通过，表单校验失败常用它。',
  },
  { code: 423, name: 'Locked', summary: '（WebDAV）资源被锁定。' },
  {
    code: 424,
    name: 'Failed Dependency',
    summary: '（WebDAV）因为另一个请求失败，本请求也做不了。',
  },
  { code: 425, name: 'Too Early', summary: '担心重放攻击，拒绝处理过早到达的请求。' },
  {
    code: 426,
    name: 'Upgrade Required',
    summary: '要求客户端升级协议（如强制 HTTPS 或 HTTP/2）。',
  },
  {
    code: 428,
    name: 'Precondition Required',
    summary: '服务端要求带条件请求头，防止「最后写入覆盖别人改动」。',
  },
  {
    code: 429,
    name: 'Too Many Requests',
    summary: '触发限流。看 Retry-After 头决定等多久，检查是否缺少退避策略。',
  },
  {
    code: 431,
    name: 'Request Header Fields Too Large',
    summary: '请求头过大，常见于 Cookie 累积太多。',
  },
  {
    code: 451,
    name: 'Unavailable For Legal Reasons',
    summary: '因法律原因不可访问（如被要求下架的内容）。',
  },

  {
    code: 500,
    name: 'Internal Server Error',
    summary: '服务端代码抛异常了，先翻服务端日志的堆栈。',
  },
  { code: 501, name: 'Not Implemented', summary: '服务端不支持该请求方法对应的功能。' },
  {
    code: 502,
    name: 'Bad Gateway',
    summary: '网关从上游收到了无效响应，多半是上游进程挂了或端口写错。',
  },
  {
    code: 503,
    name: 'Service Unavailable',
    summary: '服务暂时不可用（过载或维护中），看 Retry-After 决定重试时机。',
  },
  {
    code: 504,
    name: 'Gateway Timeout',
    summary: '网关等上游响应超时。与 502 的区别：502 是上游答复无效，504 是上游压根没答复。',
  },
  { code: 505, name: 'HTTP Version Not Supported', summary: '服务端不支持请求使用的 HTTP 版本。' },
  { code: 506, name: 'Variant Also Negotiates', summary: '内容协商本身配置有误，导致循环。' },
  { code: 507, name: 'Insufficient Storage', summary: '（WebDAV）存储空间不足。' },
  { code: 508, name: 'Loop Detected', summary: '（WebDAV）处理请求时检测到无限循环。' },
  { code: 510, name: 'Not Extended', summary: '还需要对请求做进一步扩展，服务端才会处理。' },
  {
    code: 511,
    name: 'Network Authentication Required',
    summary: '需要先通过网络的登录认证（如公共 WiFi 的准入页）。',
  },
];

/**
 * 检索状态码。
 *
 * 空关键词返回全部；否则按「码值前缀、英文名称、中文说明」三路匹配，
 * 大小写不敏感 —— 输入 `404`、`not found`、`找不到` 都能命中。
 *
 * @param keyword 关键词
 * @returns 命中的条目（保持码值升序）
 */
export function searchHttpStatus(keyword: string): HttpStatusEntry[] {
  const needle = keyword.trim().toLowerCase();
  if (!needle) return [...HTTP_STATUSES];

  return HTTP_STATUSES.filter(
    (entry) =>
      String(entry.code).includes(needle) ||
      entry.name.toLowerCase().includes(needle) ||
      entry.summary.toLowerCase().includes(needle),
  );
}
