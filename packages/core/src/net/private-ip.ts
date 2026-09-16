/**
 * 私网 / 保留地址判定（SSRF 防护的核心）。
 *
 * 为什么需要：收藏功能要按用户给的地址去抓网页元数据。
 * 若不加限制，`http://127.0.0.1:3000/api/v1/...` 或
 * `http://192.168.1.1/admin` 都会被本机服务「替用户」请求一次 ——
 * 这既是信息泄露，也可能触发内网设备的写操作。
 *
 * 放在 core 是因为它是**纯逻辑且必须被测到**：
 * 这类地址判断写错一位（比如把 172.16/12 写成 172.16/16）
 * 不会有任何报错，只会静默放过一部分地址。
 */

/** 需要拒绝的 IPv4 网段（前缀长度以比特计） */
const BLOCKED_V4: Array<{ prefix: number; bits: number; reason: string }> = [
  { prefix: 0x00000000, bits: 8, reason: 'this-network' }, // 0.0.0.0/8
  { prefix: 0x0a000000, bits: 8, reason: 'private' }, // 10.0.0.0/8
  { prefix: 0x64400000, bits: 10, reason: 'cgnat' }, // 100.64.0.0/10
  { prefix: 0x7f000000, bits: 8, reason: 'loopback' }, // 127.0.0.0/8
  { prefix: 0xa9fe0000, bits: 16, reason: 'link-local' }, // 169.254.0.0/16
  { prefix: 0xac100000, bits: 12, reason: 'private' }, // 172.16.0.0/12
  { prefix: 0xc0a80000, bits: 16, reason: 'private' }, // 192.168.0.0/16
  { prefix: 0xc6120000, bits: 15, reason: 'benchmark' }, // 198.18.0.0/15
  { prefix: 0xe0000000, bits: 4, reason: 'multicast' }, // 224.0.0.0/4
  { prefix: 0xf0000000, bits: 4, reason: 'reserved' }, // 240.0.0.0/4
];

/**
 * 把点分十进制 IPv4 解析为 32 位整数。
 *
 * @param ip 点分十进制地址
 * @returns 32 位无符号整数；格式非法时返回 null
 */
function parseIpv4(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    // 拒绝 '01' 这类前导零写法：部分解析器会当成八进制，导致「校验的 IP」与
    // 「实际连接的 IP」不是同一个 —— 这正是 SSRF 绕过常用的手法
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;

    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }

  return value >>> 0;
}

/**
 * 判断一个 IP 字面量是否属于私网 / 保留地址。
 *
 * 支持 IPv4 与 IPv6（含 IPv4 映射写法 `::ffff:127.0.0.1`）。
 * **不接受主机名** —— 调用方必须先自行解析 DNS，
 * 否则 `localhost` 这类名字会绕过判断。
 *
 * @param ip IP 字面量（v4 或 v6）
 * @returns 是否应当拒绝
 */
export function isBlockedAddress(ip: string): boolean {
  const value = ip
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  if (!value) return true;

  // IPv4 映射的 IPv6（::ffff:127.0.0.1）先还原成 IPv4 再判断
  const mapped = value.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  const candidate = mapped?.[1] ?? value;

  if (candidate.includes('.')) {
    const parsed = parseIpv4(candidate);
    // 解析不出来的一律拒绝：宁可误拒也不要放过
    if (parsed === null) return true;

    return BLOCKED_V4.some(({ prefix, bits }) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return (parsed & mask) >>> 0 === (prefix & mask) >>> 0;
    });
  }

  // IPv6：先确认它**确实是**合法的 IPv6 字面量。
  // 不合法的一律按拒绝处理 —— 这个函数是安全闸门，默认必须是「关」而不是「开」。
  // 否则调用方一旦误传主机名（如 `localhost`），就会直接放过去。
  if (!candidate.includes(':') || !/^[0-9a-f:]+$/.test(candidate)) return true;

  if (candidate === '::1' || candidate === '::') return true;
  if (candidate.startsWith('fc') || candidate.startsWith('fd')) return true; // fc00::/7 唯一本地地址
  if (/^fe[89ab]/.test(candidate)) return true; // fe80::/10 链路本地

  return false;
}
