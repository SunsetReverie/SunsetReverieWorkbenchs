import { describe, expect, it } from 'vitest';
import { decodeEntities, isBlockedAddress, normalizeUrl, parseHtmlMeta, sliceHead } from '../src';

describe('normalizeUrl · URL 规范化', () => {
  it('缺少协议时补 https', () => {
    const result = normalizeUrl('example.com/a');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe('https://example.com/a');
  });

  it('去掉末尾斜杠与 hash', () => {
    const result = normalizeUrl('https://example.com/a/#section');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe('https://example.com/a');
  });

  it('去掉 utm 等跟踪参数', () => {
    const result = normalizeUrl('https://example.com/a?utm_source=x&utm_medium=y&id=7&fbclid=z');
    expect(result.ok).toBe(true);
    // 只留 id，且不带多余的分隔符
    if (result.ok) expect(result.value.url).toBe('https://example.com/a?id=7');
  });

  it('保留有语义的查询参数（如 from）', () => {
    // from / ref 有时决定页面内容，不能当跟踪参数删掉
    const result = normalizeUrl('https://example.com/a?from=share');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe('https://example.com/a?from=share');
  });

  it('参数顺序不同也得到同一个去重键', () => {
    const first = normalizeUrl('https://example.com/a?b=2&a=1');
    const second = normalizeUrl('https://example.com/a?a=1&b=2');
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) expect(first.value.urlKey).toBe(second.value.urlKey);
  });

  it('www 与协议差异不影响去重键', () => {
    const withWww = normalizeUrl('https://www.example.com/a');
    const without = normalizeUrl('http://example.com/a');
    expect(withWww.ok && without.ok).toBe(true);
    if (withWww.ok && without.ok) {
      expect(withWww.value.urlKey).toBe(without.value.urlKey);
      // 但展示用的 url 保留用户实际使用的形态
      expect(withWww.value.url).toBe('https://www.example.com/a');
    }
  });

  it('domain 去掉 www 前缀', () => {
    const result = normalizeUrl('https://www.example.com/a');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.domain).toBe('example.com');
  });

  it('保留非默认端口（不同端口可能是不同服务）', () => {
    const result = normalizeUrl('http://example.com:8080/a');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe('http://example.com:8080/a');
  });

  it('拒绝非 http(s) 协议', () => {
    for (const raw of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'data:text/html,x',
      'ftp://a.com',
    ]) {
      const result = normalizeUrl(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('protocol');
    }
  });

  it('拒绝空串与无法解析的输入', () => {
    expect(normalizeUrl('').ok).toBe(false);
    expect(normalizeUrl('   ').ok).toBe(false);
    expect(normalizeUrl('http://').ok).toBe(false);
  });

  it('拒绝「非 ASCII 的伪网址」（URL 解析器会把它当成 IDN 域名接受）', () => {
    // 不加这一条，「根本不是地址」会被解析成合法的 punycode 单标签主机名，
    // 一路通过校验并存成一条永远打不开的收藏
    expect(normalizeUrl('根本不是地址').ok).toBe(false);
    expect(normalizeUrl('随便写点什么').ok).toBe(false);
  });

  it('没写协议的单标签主机名也拒绝（不可能是公网域名）', () => {
    expect(normalizeUrl('myhost').ok).toBe(false);
  });

  it('明确写了协议时保留单标签主机名（内网地址是真实用法）', () => {
    const result = normalizeUrl('http://router/');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.url).toBe('http://router');
  });
});

describe('isBlockedAddress · 私网与保留地址', () => {
  it('拒绝回环地址', () => {
    expect(isBlockedAddress('127.0.0.1')).toBe(true);
    expect(isBlockedAddress('127.255.255.254')).toBe(true);
    expect(isBlockedAddress('::1')).toBe(true);
  });

  it('拒绝三类私网段', () => {
    expect(isBlockedAddress('10.0.0.1')).toBe(true);
    expect(isBlockedAddress('10.255.255.255')).toBe(true);
    expect(isBlockedAddress('172.16.0.1')).toBe(true);
    expect(isBlockedAddress('172.31.255.255')).toBe(true);
    expect(isBlockedAddress('192.168.1.1')).toBe(true);
  });

  it('172 网段的边界：172.15 与 172.32 是公网', () => {
    // /12 写成 /16 是这类判断最常见的错法，边界必须钉住
    expect(isBlockedAddress('172.15.0.1')).toBe(false);
    expect(isBlockedAddress('172.32.0.1')).toBe(false);
  });

  it('拒绝链路本地、CGNAT 与保留段', () => {
    expect(isBlockedAddress('169.254.169.254')).toBe(true); // 云元数据服务
    expect(isBlockedAddress('100.64.0.1')).toBe(true);
    expect(isBlockedAddress('0.0.0.0')).toBe(true);
    expect(isBlockedAddress('224.0.0.1')).toBe(true);
    expect(isBlockedAddress('255.255.255.255')).toBe(true);
  });

  it('拒绝 IPv6 唯一本地与链路本地', () => {
    expect(isBlockedAddress('fc00::1')).toBe(true);
    expect(isBlockedAddress('fd12:3456::1')).toBe(true);
    expect(isBlockedAddress('fe80::1')).toBe(true);
    expect(isBlockedAddress('::')).toBe(true);
  });

  it('识别 IPv4 映射的 IPv6（常见绕过手法）', () => {
    expect(isBlockedAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedAddress('::ffff:192.168.1.1')).toBe(true);
    expect(isBlockedAddress('::ffff:8.8.8.8')).toBe(false);
  });

  it('拒绝前导零写法（八进制解析绕过）', () => {
    // 0177.0.0.1 在部分解析器里等于 127.0.0.1
    expect(isBlockedAddress('0177.0.0.1')).toBe(true);
    expect(isBlockedAddress('010.0.0.1')).toBe(true);
  });

  it('放行公网地址', () => {
    expect(isBlockedAddress('8.8.8.8')).toBe(false);
    expect(isBlockedAddress('1.1.1.1')).toBe(false);
    expect(isBlockedAddress('93.184.216.34')).toBe(false);
    expect(isBlockedAddress('2606:4700::1111')).toBe(false);
  });

  it('无法解析的输入一律按拒绝处理', () => {
    expect(isBlockedAddress('')).toBe(true);
    expect(isBlockedAddress('not-an-ip')).toBe(true);
    expect(isBlockedAddress('999.1.1.1')).toBe(true);
    expect(isBlockedAddress('1.2.3')).toBe(true);
  });
});

describe('decodeEntities · 实体解码', () => {
  it('解码常见命名实体', () => {
    expect(decodeEntities('A &amp; B &lt;C&gt; &quot;D&quot;')).toBe('A & B <C> "D"');
  });

  it('解码数字实体（十进制与十六进制）', () => {
    expect(decodeEntities('&#65;&#x42;')).toBe('AB');
  });

  it('不认识的实体原样保留', () => {
    expect(decodeEntities('&unknownentity;')).toBe('&unknownentity;');
  });
});

describe('parseHtmlMeta · 网页元数据解析', () => {
  const base = 'https://example.com/post/1';

  it('优先使用 og:title', () => {
    const html = '<title>站点名 - 文章标题</title><meta property="og:title" content="文章标题">';
    expect(parseHtmlMeta(html, base).title).toBe('文章标题');
  });

  it('没有 og:title 时回退 <title> 并解码实体', () => {
    const html = '<title>A &amp; B</title>';
    expect(parseHtmlMeta(html, base).title).toBe('A & B');
  });

  it('描述优先 og:description', () => {
    const html =
      '<meta name="description" content="普通描述"><meta property="og:description" content="OG 描述">';
    expect(parseHtmlMeta(html, base).description).toBe('OG 描述');
  });

  it('属性顺序颠倒也能取到 content', () => {
    const html = '<meta content="内容在前" name="description">';
    expect(parseHtmlMeta(html, base).description).toBe('内容在前');
  });

  it('相对路径的图标解析为绝对地址', () => {
    const html = '<link rel="icon" href="/favicon.ico">';
    expect(parseHtmlMeta(html, base).faviconUrl).toBe('https://example.com/favicon.ico');
  });

  it('支持 shortcut icon 与 href 在前的写法', () => {
    const html = '<link href="/a.png" rel="shortcut icon">';
    expect(parseHtmlMeta(html, base).faviconUrl).toBe('https://example.com/a.png');
  });

  it('缺失字段返回空串 / null，不抛错', () => {
    const meta = parseHtmlMeta('<html><head></head></html>', base);
    expect(meta).toEqual({ title: '', description: '', faviconUrl: null });
  });

  it('标题里的换行与多余空白被压平', () => {
    const html = '<title>\n   多行标题\n  </title>';
    expect(parseHtmlMeta(html, base).title).toBe('多行标题');
  });
});

describe('sliceHead · 头部截断', () => {
  it('截到 </head> 为止，不含正文', () => {
    const html = '<head><title>T</title></head><body>很长的正文</body>';
    expect(sliceHead(html)).toBe('<head><title>T</title>');
  });

  it('没有 </head> 时原样返回（可能不是完整文档）', () => {
    const html = '<title>T</title>';
    expect(sliceHead(html)).toBe(html);
  });

  it('大小写不敏感', () => {
    expect(sliceHead('<HEAD><title>T</TITLE></HEAD><body>x')).toBe('<HEAD><title>T</TITLE>');
  });
});
