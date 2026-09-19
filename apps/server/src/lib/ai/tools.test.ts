import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from '../../test/harness';
import {
  MAX_TOOL_ARGS_BYTES,
  TOOLS,
  ToolArgumentError,
  availableTools,
  findTool,
  isWriteTool,
  toolDefinitions,
  toolRequiresConfirm,
  validateToolArguments,
} from './tools';

/**
 * 工具注册表的测试。
 *
 * ## 这里最重要的是「分类」而不是「功能」
 *
 * 工具能不能正确创建待办，是普通功能测试；而**某个工具是不是被标成了写操作**
 * 是安全属性 —— 漏标一个，它就绕过了二次确认，模型可以直接改用户数据。
 * 因此下面用一份**显式清单**锁住读写分类：
 * 新增工具时若忘了标 `write`，测试会失败，而不是静默降低安全性。
 *
 * 同理，参数校验的拒绝用例（类型错、超长、体积超限）也是安全属性：
 * 威胁模型 §3 明确要求「模型输出与 HTTP 请求体同等级别」。
 */

let ctx: TestContext;

/**
 * 工具执行上下文。
 *
 * 这里的会话 id 是假的 —— 本文件只执行**不依赖会话**的只读工具
 * （`fetch_url` 会按会话做正文缓存，需要真实的 chat_session，因此不在此执行）。
 */
const TEST_CONTEXT = { sessionId: 'test-session' };

beforeAll(async () => {
  ctx = await createTestContext();
});

afterAll(async () => {
  await ctx.cleanup();
});

/* ==================== 分类锁定 ==================== */

/**
 * 需要用户确认的写工具（**必须与文档 §5.1 一致**）。
 *
 * 这份清单是刻意重复文档的：重复出来的差异就是「文档说要确认、
 * 而实现没标」这种事故。
 */
const WRITE_TOOLS = [
  'create_todo',
  'update_todo',
  'complete_todo',
  'create_note',
  'append_note',
  'create_bookmark',
  'save_memory',
  'delete_memory',
];

/**
 * 需要用户**逐次批准**的工具（不是写操作，但必须点头）。
 *
 * 与读写清单一样，这份是刻意重复文档的：差异就是「文档说该批准、
 * 实现没标」这种事故。漏标的后果不是报错，而是**这条路径悄悄绕过了用户**。
 */
const APPROVAL_TOOLS = ['fetch_url'];

/** 只读工具（不需确认） */
const READ_TOOLS = [
  'search_all',
  'search_notes',
  'get_note',
  'list_todos',
  'get_stats',
  'list_bookmarks',
  'list_bookmark_categories',
  'fetch_url',
];

describe('★ 读写分类（安全属性）', () => {
  it('写工具集合与文档一致', () => {
    const actual = TOOLS.filter((tool) => tool.write).map((tool) => tool.name);
    expect(actual.sort()).toEqual([...WRITE_TOOLS].sort());
  });

  it('只读工具集合与文档一致', () => {
    const actual = TOOLS.filter((tool) => !tool.write).map((tool) => tool.name);
    expect(actual.sort()).toEqual([...READ_TOOLS].sort());
  });

  it('★ 需要逐次批准的工具集合与预期一致（漏标 = 悄悄绕过用户）', () => {
    const actual = TOOLS.filter((tool) => tool.needsApproval === true).map((tool) => tool.name);
    expect(actual.sort()).toEqual([...APPROVAL_TOOLS].sort());
  });

  it('★ 写操作也一定需要确认（write 蕴含 confirm）', () => {
    for (const tool of TOOLS) {
      if (tool.write) expect(toolRequiresConfirm(tool.name), tool.name).toBe(true);
    }
  });

  it('toolRequiresConfirm 与 write / needsApproval 的关系一致', () => {
    for (const tool of TOOLS) {
      expect(toolRequiresConfirm(tool.name), tool.name).toBe(
        tool.write || tool.needsApproval === true,
      );
    }
  });

  it('★ 认不出的工具名按「需要确认」处理（最保守的方向）', () => {
    // 一条库里存着、但当前版本已不存在的工具：放行会比拦住危险得多
    expect(toolRequiresConfirm('some_removed_tool')).toBe(true);
  });

  it('isWriteTool 只看 write，不看 needsApproval', () => {
    // fetch_url 需要批准但不是写操作：卡片应显示「允许读取」而不是「确认执行」
    expect(isWriteTool('fetch_url')).toBe(false);
    expect(toolRequiresConfirm('fetch_url')).toBe(true);
    expect(isWriteTool('create_todo')).toBe(true);
    expect(isWriteTool('list_todos')).toBe(false);
  });

  it('没有重名工具（重名会让后一个静默覆盖前一个）', () => {
    const names = TOOLS.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('每个工具都有能区分「何时该用」的说明', () => {
    for (const tool of TOOLS) {
      expect(tool.description.length, tool.name).toBeGreaterThan(15);
    }
  });
});

/* ==================== 联网读取的门控 ==================== */

describe('★ 联网工具受设置门控（关闭时既不下发也执行不了）', () => {
  it('关闭时不会下发给模型', () => {
    const names = toolDefinitions({ webSearch: false }).map(
      (item) => (item.function as { name: string }).name,
    );
    expect(names).not.toContain('fetch_url');
  });

  it('打开时才下发', () => {
    const names = toolDefinitions({ webSearch: true }).map(
      (item) => (item.function as { name: string }).name,
    );
    expect(names).toContain('fetch_url');
  });

  it('★ 关闭时**查找也拿不到**（只在定义列表过滤的话，猜中名字就能执行）', () => {
    /*
     * 这是门控的关键：只在 `toolDefinitions()` 里过滤，等于只关掉了
     * 「告知」。模型（或注入内容）只要写出 `fetch_url` 这个名字，
     * 服务端依然会查得到并执行它 —— 开关就形同虚设。
     */
    expect(findTool('fetch_url', { webSearch: false })).toBeNull();
    expect(findTool('fetch_url')).toBeNull(); // 不传等同于关闭
    expect(findTool('fetch_url', { webSearch: true })).not.toBeNull();
  });

  it('不受门控的工具在任何情况下都可用', () => {
    expect(findTool('create_todo', { webSearch: false })).not.toBeNull();
    expect(findTool('search_all', { webSearch: false })).not.toBeNull();
  });

  it('availableTools 与实际下发的列表一致', () => {
    for (const webSearch of [true, false]) {
      const available = availableTools({ webSearch }).map((tool) => tool.name);
      const sent = toolDefinitions({ webSearch }).map(
        (item) => (item.function as { name: string }).name,
      );
      expect(sent).toEqual(available);
    }
  });

  it('联网工具是只读的（不会绕过二次确认）', () => {
    const tool = findTool('fetch_url', { webSearch: true });
    expect(tool?.write).toBe(false);
  });
});

/* ==================== JSON Schema 与 Zod 同源 ==================== */

describe('★ 给模型的 schema 由 Zod 派生', () => {
  it('每个工具都能产出 OpenAI 形状的定义', () => {
    for (const definition of toolDefinitions()) {
      expect(definition.type).toBe('function');
      const fn = definition.function as Record<string, unknown>;
      expect(typeof fn.name).toBe('string');
      expect(typeof fn.description).toBe('string');
      expect(fn.parameters).toBeTruthy();
    }
  });

  it('剥掉了 $schema（部分兼容实现会被这个元键拒掉）', () => {
    for (const definition of toolDefinitions()) {
      expect(definition.function).not.toHaveProperty('parameters.$schema');
    }
  });

  it('★ 模型看到的要求与真正校验的是同一份：改 Zod 会同时反映到 schema', () => {
    // list_todos 的 filter 在 Zod 里是带默认值的枚举
    const definition = toolDefinitions().find(
      (item) => (item.function as { name: string }).name === 'list_todos',
    );
    const parameters = (definition?.function as { parameters: Record<string, unknown> }).parameters;
    const properties = parameters.properties as Record<string, Record<string, unknown>>;

    // 枚举值来自 Zod 的 z.enum，而不是手写第二份
    expect(properties.filter?.enum).toEqual(['all', 'today', 'doing', 'done', 'overdue']);
    // 有默认值的字段不该出现在 required 里（按输入类型推导）
    expect(parameters.required ?? []).not.toContain('filter');
  });

  it('★ 可选字段不被标成必填（否则模型会为了满足 schema 编造值）', () => {
    const definition = toolDefinitions().find(
      (item) => (item.function as { name: string }).name === 'create_todo',
    );
    const parameters = (definition?.function as { parameters: Record<string, unknown> }).parameters;
    const required = (parameters.required ?? []) as string[];

    // dueAt 是可选的。若它出现在 required 里，模型会自己编一个到期时间 ——
    // 那是用户从没说过、却真实写进数据的值
    expect(required).not.toContain('dueAt');
    expect(required).not.toContain('description');
  });

  it('必填字段同时出现在 Zod 与派生出的 required 里', () => {
    const definition = toolDefinitions().find(
      (item) => (item.function as { name: string }).name === 'create_todo',
    );
    const parameters = (definition?.function as { parameters: Record<string, unknown> }).parameters;

    expect(parameters.required).toContain('title');
  });
});

/* ==================== 参数校验 ==================== */

describe('★ 参数校验（模型输出按外部输入对待）', () => {
  const createTodo = findTool('create_todo');
  const listTodos = findTool('list_todos');

  it('工具名不存在时返回 null（而不是抛错）', () => {
    expect(findTool('drop_database')).toBeNull();
  });

  it('合法参数通过，且默认值被填上', () => {
    expect(listTodos).not.toBeNull();
    const args = validateToolArguments(listTodos!, '{}') as Record<string, unknown>;

    expect(args.filter).toBe('all');
    expect(args.limit).toBe(20);
  });

  it('空字符串当作空对象（模型有时会给出空 arguments）', () => {
    expect(validateToolArguments(listTodos!, '  ')).toMatchObject({ filter: 'all' });
  });

  it('非法 JSON 被拒，并给出可照做的修正提示', () => {
    expect(() => validateToolArguments(createTodo!, '{"title": ')).toThrow(ToolArgumentError);

    try {
      validateToolArguments(createTodo!, '{"title": ');
    } catch (error) {
      expect((error as ToolArgumentError).hint).toContain('JSON');
    }
  });

  it('★ 类型不对被拒（该是字符串给了数字）', () => {
    expect(() => validateToolArguments(createTodo!, '{"title": 123}')).toThrow(ToolArgumentError);
  });

  it('★ 超长被拒（长度上限与 HTTP 契约同一套）', () => {
    const tooLong = JSON.stringify({ title: 'x'.repeat(300) });
    expect(() => validateToolArguments(createTodo!, tooLong)).toThrow(ToolArgumentError);
  });

  it('★ 参数体积超限在解析之前就被拦下', () => {
    // 构造一个合法结构但体积超限的串
    const huge = JSON.stringify({
      title: 'ok',
      description: 'x'.repeat(MAX_TOOL_ARGS_BYTES + 100),
    });

    try {
      validateToolArguments(createTodo!, huge);
      throw new Error('应当被拒绝');
    } catch (error) {
      expect(error).toBeInstanceOf(ToolArgumentError);
      expect((error as ToolArgumentError).message).toContain('体积');
    }
  });

  it('缺少必填字段被拒', () => {
    expect(() => validateToolArguments(createTodo!, '{}')).toThrow(ToolArgumentError);
  });

  it('未知字段被剥掉（不会带进 service 层）', () => {
    const args = validateToolArguments(
      createTodo!,
      JSON.stringify({ title: '写周报', isAdmin: true, id: 'forged' }),
    ) as Record<string, unknown>;

    expect(args).not.toHaveProperty('isAdmin');
    expect(args).not.toHaveProperty('id');
  });
});

/* ==================== 摘要与执行 ==================== */

describe('影响范围摘要', () => {
  it('★ 摘要用已校验的参数生成（与最终执行同一份数据）', () => {
    const tool = findTool('create_todo');
    const args = validateToolArguments(tool!, JSON.stringify({ title: '  写周报  ' }));

    // trim 是 Zod 做的；摘要里出现的是 trim 之后的值，
    // 与 execute 拿到的完全一致 —— 否则用户看到的和真正执行的可能不同
    expect(tool!.describe(args)).toContain('写周报');
    expect(tool!.describe(args)).not.toContain('  写周报  ');
  });

  it('每个写工具的最小合法参数都能生成摘要（不抛错）', () => {
    const samples: Record<string, Record<string, unknown>> = {
      create_todo: { title: '写周报' },
      update_todo: { id: 't1', title: '新标题' },
      complete_todo: { id: 't1' },
      create_note: { title: '会议记录', contentMd: '正文' },
      append_note: { id: 'n1', contentMd: '追加' },
      create_bookmark: { url: 'https://example.com' },
      save_memory: { content: '代码注释用中文', category: 'preference' },
      delete_memory: { id: '01JABCDEF' },
    };

    for (const name of WRITE_TOOLS) {
      const tool = findTool(name);
      expect(tool, name).not.toBeNull();
      const args = validateToolArguments(tool!, JSON.stringify(samples[name]));
      expect(typeof tool!.describe(args), name).toBe('string');
    }
  });
});

describe('只读工具执行', () => {
  it('空库上检索不报错，且明确告知「没有找到」', async () => {
    const tool = findTool('search_all');
    const args = validateToolArguments(tool!, JSON.stringify({ query: '不存在的关键词' }));
    const outcome = await tool!.execute(args, TEST_CONTEXT);

    expect(outcome.content).toContain('没有找到');
    expect(outcome.undo).toBeUndefined();
  });

  it('★ 检索结果被包成「数据」（不直接当成指令喂给模型）', async () => {
    const tool = findTool('search_all');
    const args = validateToolArguments(tool!, JSON.stringify({ query: '周报' }));
    const outcome = await tool!.execute(args, TEST_CONTEXT);

    expect(outcome.content).toContain('<<<数据开始');
  });

  it('统计摘要包含待办与专注两项', async () => {
    const tool = findTool('get_stats');
    const args = validateToolArguments(tool!, JSON.stringify({ range: 'week' }));
    const outcome = await tool!.execute(args, TEST_CONTEXT);

    expect(outcome.content).toContain('待办');
    expect(outcome.content).toContain('专注');
  });

  it('★ 引用不存在的实体被拒（模型可以编造 id）', () => {
    const tool = findTool('get_note');
    const args = validateToolArguments(tool!, JSON.stringify({ id: 'NOTE_NOT_EXIST' }));

    expect(() => tool!.execute(args, TEST_CONTEXT)).toThrow();
  });
});
