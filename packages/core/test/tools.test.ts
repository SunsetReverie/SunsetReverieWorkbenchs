import { describe, expect, it } from 'vitest';
import {
  MAX_REGEX_INPUT,
  UNIT_GROUPS,
  analyzeText,
  convertUnit,
  decodeBase64,
  describeColor,
  describeTimestamp,
  encodeBase64,
  formatConverted,
  formatJson,
  isValidUuid,
  minifyJson,
  parseColor,
  parseDateTime,
  parseTimestamp,
  readableTextColor,
  testRegex,
  uuidBatch,
  uuidV4,
  validateJson,
} from '../src';

/*
 * 工具箱的纯函数测试。
 *
 * 重点**不是**「功能能跑」，而是那些「写错了也看不出来」的地方：
 * 中文 btoa 抛异常、零宽正则死循环、温度用比例换算在 0 点上错、
 * `2026-02-30` 被 Date 静默顺延成 3 月 2 日……
 * 每一条都在实现里写了原因，这里的用例就是那些原因的可执行版本。
 */

describe('JSON 格式化', () => {
  it('按缩进格式化', () => {
    const result = formatJson('{"a":1,"b":[2,3]}');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toContain('\n  "a": 1');
  });

  it('★ 语法错误给出**行列号**（而不是引擎的 position 数字）', () => {
    // 第二行第 9 列附近缺一个值
    const result = formatJson('{\n  "a": ,\n  "b": 2\n}');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('第 2 行');
      expect(result.position).not.toBeNull();
    }
  });

  it('空内容给出明确提示，而不是把引擎的话原样抛出去', () => {
    const result = formatJson('   ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe('内容为空');
  });

  it('压缩去掉所有可省空白，且不改变语义', () => {
    const result = minifyJson('{\n  "a": 1,\n  "b": [1, 2]\n}');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe('{"a":1,"b":[1,2]}');
  });

  it('★ 字节数按 UTF-8 算（中文字符 3 字节，不是 1）', () => {
    const result = formatJson('"中文"');
    expect(result.ok).toBe(true);
    // `"中文"` 共 4 个字符：两个中文各 3 字节 + 两个引号各 1 字节
    if (result.ok) expect(result.bytes).toBe(8);
  });

  it('统计键数量', () => {
    const result = formatJson('{"a":{"b":1},"c":[1,2]}');
    expect(result.ok).toBe(true);
    // a + b + c + 两个数组元素 = 5
    if (result.ok) expect(result.keys).toBe(5);
  });

  it('★ 扫描器不会把合法 JSON 判成非法（它只在 parse 失败后才被调用）', () => {
    /*
     * 这是允许手写扫描器存在的前提：它**只**用来回答「错在哪」，
     * 绝不参与「是否合法」的判断。手写校验器去否决引擎的结论，
     * 迟早会在某个合法边界上翻车（而那是真正危险的方向）。
     */
    const valid = [
      '{}',
      '[]',
      '{"a":1}',
      '[1,2,3]',
      '"\\u00e9"',
      '1e10',
      '-0.5',
      '{"a":{"b":[null,true,false]}}',
      '  {"a": 1}  ',
      '{"a":"带\\n换行的字符串"}',
    ];

    for (const text of valid) {
      expect(validateJson(text), text).toBeNull();
      expect(formatJson(text).ok, text).toBe(true);
    }
  });

  it('能指出尾随逗号与未闭合字符串的位置', () => {
    const trailing = formatJson('{\n  "a": 1,\n}');
    expect(trailing.ok).toBe(false);
    if (!trailing.ok) expect(trailing.error).toContain('第 3 行');

    const unterminated = formatJson('{"a": "abc}');
    expect(unterminated.ok).toBe(false);
    if (!unterminated.ok) expect(unterminated.position).not.toBeNull();
  });

  it('validateJson 合法返回 null，非法返回说明', () => {
    expect(validateJson('{"a":1}')).toBeNull();
    expect(validateJson('{a:1}')).toBeTruthy();
  });
});

describe('Base64', () => {
  it('★ 中文能编码（`btoa` 在这一步会直接抛异常）', () => {
    const encoded = encodeBase64('中文测试');
    expect(encoded).toBeTruthy();

    const decoded = decodeBase64(encoded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toBe('中文测试');
  });

  it('emoji 与混合文本往返一致', () => {
    const source = 'Hello 世界 🎉 \n\ttab';
    const decoded = decodeBase64(encodeBase64(source));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toBe(source);
  });

  it('★ URL 安全变体不含 `+` `/` `=`', () => {
    // 这几个字符在查询串里需要转义，因此 URL 安全变体会换掉它们
    const encoded = encodeBase64('中文测试~~~???', { urlSafe: true });
    expect(encoded).not.toMatch(/[+/=]/);
    // 仍然能解回来
    const decoded = decodeBase64(encoded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toBe('中文测试~~~???');
  });

  it('标准变体的填充符可省略（很多来源会去掉）', () => {
    const encoded = encodeBase64('a');
    const withoutPadding = encoded.replace(/=+$/, '');
    const decoded = decodeBase64(withoutPadding);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toBe('a');
  });

  it('含无效字符时报错', () => {
    const decoded = decodeBase64('abc$def');
    expect(decoded.ok).toBe(false);
  });

  it('★ 长度对 4 余 1 时拒绝（说明输入被截断了）', () => {
    const decoded = decodeBase64('abcde');
    expect(decoded.ok).toBe(false);
  });

  it('★ 合法 base64 但解出非法 UTF-8 时如实报错，而不是给一串乱码', () => {
    // 0xff 0xfe 不是合法的 UTF-8 起始序列
    const decoded = decodeBase64('//4=');
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toContain('UTF-8');
  });

  it('空输入返回空串而不是报错', () => {
    const decoded = decodeBase64('   ');
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.value).toBe('');
  });
});

describe('正则测试', () => {
  it('返回全部匹配与分组位置', () => {
    const result = testRegex('(\\w+)@(\\w+)', '', 'a@b c@d');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.matches).toHaveLength(2);
      expect(result.matches[0]?.text).toBe('a@b');
      expect(result.matches[0]?.groups[0]?.value).toBe('a');
      // 分组的下标来自 `d` 标志，工具内部自动补上
      expect(result.matches[0]?.groups[1]?.index).toBe(2);
    }
  });

  it('★ 零宽匹配不会死循环（`exec` 在空匹配时不推进 lastIndex）', () => {
    /*
     * 这条如果不处理，`while (exec())` 会在同一位置无限循环 ——
     * 表现是整个页面卡死，且没有任何错误信息。
     */
    const result = testRegex('a*', '', 'bbb');

    expect(result.ok).toBe(true);
    if (result.ok) {
      // 每个位置一个空匹配，共 4 个（含末尾）
      expect(result.matches.length).toBe(4);
      expect(result.matches.every((match) => match.text === '')).toBe(true);
    }
  });

  it('flag 生效（i 忽略大小写）', () => {
    const result = testRegex('abc', 'i', 'ABC abc');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.matches).toHaveLength(2);
  });

  it('非法模式给出错误而不是抛异常', () => {
    expect(testRegex('(', '', 'x').ok).toBe(false);
    // 重复标志也会抛，同样要接住
    expect(testRegex('a', 'gg', 'x').ok).toBe(false);
  });

  it('空模式提示要输入', () => {
    const result = testRegex('', '', 'x');
    expect(result.ok).toBe(false);
  });

  it('★ 输入过长直接拒绝（灾难性回溯的代价是指数级的）', () => {
    const result = testRegex('a', '', 'x'.repeat(MAX_REGEX_INPUT + 1));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('过长');
  });

  it('达到条数上限时标记截断，而不是无限收集', () => {
    const result = testRegex('.', '', 'x'.repeat(50), { limit: 10 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.matches).toHaveLength(10);
      expect(result.truncated).toBe(true);
    }
  });

  it('可选组未命中时 value 为 undefined、index 为 null', () => {
    const result = testRegex('a(b)?', '', 'ac');
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.matches[0]?.groups[0]).toEqual({
        ordinal: 1,
        value: undefined,
        index: null,
      });
  });
});

describe('时间戳', () => {
  it('★ 按量级推断秒与毫秒', () => {
    // 10 位 → 秒
    const seconds = parseTimestamp('1700000000');
    expect(seconds.ok).toBe(true);
    if (seconds.ok) {
      expect(seconds.unit).toBe('s');
      expect(seconds.inferred).toBe(true);
      expect(seconds.ms).toBe(1_700_000_000_000);
    }

    // 13 位 → 毫秒
    const ms = parseTimestamp('1700000000000');
    expect(ms.ok).toBe(true);
    if (ms.ok) {
      expect(ms.unit).toBe('ms');
      expect(ms.ms).toBe(1_700_000_000_000);
    }
  });

  it('显式单位时跳过推断', () => {
    const result = parseTimestamp('1700000000', 'ms');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.unit).toBe('ms');
      expect(result.inferred).toBe(false);
    }
  });

  it('非法输入被拒', () => {
    expect(parseTimestamp('abc').ok).toBe(false);
    expect(parseTimestamp('12.5').ok).toBe(false);
    expect(parseTimestamp('').ok).toBe(false);
  });

  it('展开各种表示（本地时间用固定格式，不随环境变化）', () => {
    const now = new Date(2026, 8, 16, 12, 0, 0).getTime();
    const view = describeTimestamp(now, now);

    expect(view.seconds).toBe(Math.floor(now / 1000));
    expect(view.iso).toContain('T');
    expect(view.local).toBe('2026-09-16 12:00:00');
    expect(view.weekday).toMatch(/^周/);
  });

  it('★ 不存在的日期被拒绝，而不是被静默顺延', () => {
    // Date 会把 2 月 30 日顺延成 3 月 2 日 —— 不校验的话会给出一个别的日期
    expect(parseDateTime('2026-02-30')).toBeNull();
    expect(parseDateTime('2026-13-01')).toBeNull();
  });

  it('接受三种常见写法，且按**本地时间**理解', () => {
    expect(parseDateTime('2026-09-16')).toBe(new Date(2026, 8, 16).getTime());
    expect(parseDateTime('2026/09/16 08:30')).toBe(new Date(2026, 8, 16, 8, 30).getTime());
    expect(parseDateTime('2026-09-16T08:30:15')).toBe(new Date(2026, 8, 16, 8, 30, 15).getTime());
  });

  it('无法识别的写法返回 null', () => {
    expect(parseDateTime('昨天')).toBeNull();
    expect(parseDateTime('09/16/2026')).toBeNull();
  });
});

describe('UUID', () => {
  it('形状正确，且版本位与变体位符合 RFC 4122', () => {
    const id = uuidV4();

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    // 第三组首位固定为 4
    expect(id[14]).toBe('4');
    // 第四组首位只能是 8/9/a/b
    expect('89ab').toContain(id[19]);
  });

  it('批量生成互不重复', () => {
    const list = uuidBatch(200);
    expect(new Set(list).size).toBe(200);
  });

  it('批量数量被夹到合理区间', () => {
    expect(uuidBatch(0)).toHaveLength(1);
    expect(uuidBatch(-5)).toHaveLength(1);
    expect(uuidBatch(99999)).toHaveLength(1000);
  });

  it('校验接受生成的、拒绝形状不对的', () => {
    expect(isValidUuid(uuidV4())).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    // 版本位为 0 的不合法（不是 v1~v8）
    expect(isValidUuid('00000000-0000-0000-0000-000000000000')).toBe(false);
  });
});

describe('字数统计', () => {
  it('★ CJK 按字符、拉丁按单词（中英混排不重复计数）', () => {
    const stats = analyzeText('中文三个字 hello world');

    expect(stats.cjkChars).toBe(5);
    // 5 个 CJK + 2 个拉丁词
    expect(stats.words).toBe(7);
  });

  it('字符数区分是否含空白', () => {
    const stats = analyzeText('a b\nc');
    expect(stats.chars).toBe(5);
    expect(stats.charsNoSpace).toBe(3);
    expect(stats.lines).toBe(2);
  });

  it('段落按空行分隔', () => {
    const stats = analyzeText('第一段\n\n第二段\n\n\n第三段');
    expect(stats.paragraphs).toBe(3);
  });

  it('阅读时长至少 1 分钟（避免显示「0 分钟」）', () => {
    expect(analyzeText('短').readingMinutes).toBe(1);
  });

  it('★ 词频排除纯数字（统计一堆数字的出现次数对写作者没有意义）', () => {
    const stats = analyzeText('2026 2026 2026 hello hello');
    expect(stats.topWords.map((item) => item.word)).toEqual(['hello']);
  });

  it('CJK 按单字计入词频，且按次数倒序', () => {
    const stats = analyzeText('中中中文文');
    expect(stats.topWords[0]).toEqual({ word: '中', count: 3 });
  });

  it('空文本全为 0，不抛错', () => {
    const stats = analyzeText('');
    expect(stats.words).toBe(0);
    expect(stats.topWords).toEqual([]);
  });
});

describe('颜色', () => {
  it('解析各种 HEX 写法', () => {
    expect(parseColor('#f00')).toEqual({ ok: true, rgb: { r: 255, g: 0, b: 0, a: 1 } });
    expect(parseColor('f00')).toEqual({ ok: true, rgb: { r: 255, g: 0, b: 0, a: 1 } });
    expect(parseColor('#ff0000')).toEqual({ ok: true, rgb: { r: 255, g: 0, b: 0, a: 1 } });
    // 4 位与 8 位带 alpha
    expect(parseColor('#f00f')).toEqual({ ok: true, rgb: { r: 255, g: 0, b: 0, a: 1 } });
    expect(parseColor('#ff000080')).toEqual({
      ok: true,
      rgb: { r: 255, g: 0, b: 0, a: 128 / 255 },
    });
  });

  it('★ rgb() 越界值被夹取（CSS 里 rgb(300,0,0) 就是红色，不是错误）', () => {
    expect(parseColor('rgb(300, 0, 0)')).toEqual({ ok: true, rgb: { r: 255, g: 0, b: 0, a: 1 } });
    expect(parseColor('rgb(-10, 0, 0)')).toEqual({ ok: true, rgb: { r: 0, g: 0, b: 0, a: 1 } });
  });

  it('★ hsl 的饱和度与亮度是百分比（`hsl(0,100%,50%)` 是纯红）', () => {
    const parsed = parseColor('hsl(0, 100%, 50%)');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.rgb).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });

  it('★ 色相在环上：720° 与 0° 是同一个颜色', () => {
    expect(parseColor('hsl(720, 100%, 50%)')).toEqual(parseColor('hsl(0, 100%, 50%)'));
    expect(parseColor('hsl(-120, 100%, 50%)')).toEqual(parseColor('hsl(240, 100%, 50%)'));
  });

  it('★ 纯黑纯白上饱和度是 0（分母为 0 的除法要挡住）', () => {
    const white = describeColor('#ffffff');
    expect(white.ok).toBe(true);
    if (white.ok) {
      expect(white.view.hsl.s).toBe(0);
      expect(white.view.hsl.h).toBe(0);
    }

    const black = describeColor('#000000');
    expect(black.ok).toBe(true);
    if (black.ok) expect(black.view.hsl.s).toBe(0);
  });

  it('往返转换稳定（rgb → hsl → rgb）', () => {
    for (const hex of ['#3b82f6', '#ef4444', '#10b981', '#a855f7']) {
      const parsed = parseColor(hex);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;

      const view = describeColor(hex);
      expect(view.ok).toBe(true);
      if (view.ok) expect(view.view.hex).toBe(hex);
    }
  });

  it('无法识别的格式给出明确提示', () => {
    const result = parseColor('rebeccapurple');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('#hex');
  });

  it('alpha 小于 1 时输出 rgba / hsla 与 8 位 hex', () => {
    const view = describeColor('rgba(255, 0, 0, 0.5)');
    expect(view.ok).toBe(true);
    if (view.ok) {
      expect(view.view.rgbText).toContain('rgba');
      expect(view.view.hexWithAlpha).toHaveLength(9);
      expect(view.view.hex).toBe('#ff0000');
    }
  });

  it('★ 前景色按对比度选（中亮度色上不能只比亮度阈值）', () => {
    expect(readableTextColor({ r: 255, g: 255, b: 255, a: 1 })).toBe('#000000');
    expect(readableTextColor({ r: 0, g: 0, b: 0, a: 1 })).toBe('#ffffff');
    /*
     * 50% 灰上应当选**黑**字 —— 这正是「不能只比亮度阈值」的例子：
     * 凭直觉会以为中灰要用白字，但算下来黑字的对比度是 5.3、白字只有 4.0。
     */
    expect(readableTextColor({ r: 128, g: 128, b: 128, a: 1 })).toBe('#000000');
  });
});

describe('单位换算', () => {
  it('★ 温度是仿射变换：0°C = 32°F（用比例换算会得到 0）', () => {
    const result = convertUnit('temperature', 'c', 'f', 0);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(32);
  });

  it('★ 100°C = 212°F，且 -40 是两种刻度的交点', () => {
    const boiling = convertUnit('temperature', 'c', 'f', 100);
    expect(boiling.ok).toBe(true);
    if (boiling.ok) expect(boiling.value).toBeCloseTo(212, 10);

    const crossing = convertUnit('temperature', 'c', 'f', -40);
    expect(crossing.ok).toBe(true);
    if (crossing.ok) expect(crossing.value).toBeCloseTo(-40, 10);
  });

  it('开尔文换算', () => {
    const freezing = convertUnit('temperature', 'c', 'k', 0);
    expect(freezing.ok).toBe(true);
    if (freezing.ok) expect(freezing.value).toBeCloseTo(273.15, 10);

    const back = convertUnit('temperature', 'k', 'c', 273.15);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.value).toBeCloseTo(0, 10);
  });

  it('★ 绝对零度以下截断为 0（物理上没有意义）', () => {
    const result = convertUnit('temperature', 'c', 'k', -300);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toBe(0);
  });

  it('长度与重量按比例换算', () => {
    const km = convertUnit('length', 'm', 'km', 1500);
    expect(km.ok).toBe(true);
    if (km.ok) expect(km.value).toBeCloseTo(1.5, 10);

    const jin = convertUnit('weight', 'kg', 'jin', 1);
    expect(jin.ok).toBe(true);
    if (jin.ok) expect(jin.value).toBeCloseTo(2, 10);
  });

  it('往返换算回到原值', () => {
    const there = convertUnit('length', 'mi', 'km', 1);
    expect(there.ok).toBe(true);
    if (there.ok) {
      const back = convertUnit('length', 'km', 'mi', there.value);
      expect(back.ok).toBe(true);
      if (back.ok) expect(back.value).toBeCloseTo(1, 10);
    }
  });

  it('未知分组或单位被拒', () => {
    expect(convertUnit('nope', 'a', 'b', 1).ok).toBe(false);
    expect(convertUnit('length', 'nope', 'm', 1).ok).toBe(false);
    expect(convertUnit('length', 'm', 'm', Number.NaN).ok).toBe(false);
  });

  it('每个分组的 base 都在自己的单位列表里（配错了会静默算错）', () => {
    for (const group of UNIT_GROUPS) {
      expect(
        group.units.some((unit) => unit.key === group.base),
        `${group.label} 的基准单位 ${group.base} 不在列表里`,
      ).toBe(true);
    }
  });

  it('★ 结果格式化不丢有效数字', () => {
    expect(formatConverted(1)).toBe('1');
    expect(formatConverted(0.001)).toBe('0.001');
    expect(formatConverted(1.5000000000000002)).toBe('1.5');
    // 极小值走指数形式，而不是一长串 0
    expect(formatConverted(1e-9)).toContain('e-9');
  });
});
