import { sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

/**
 * Drizzle schema（TS 声明式）。
 *
 * 与 `migrations/*.sql` 是**同一份结构的两种表达**：
 * - 迁移文件负责「怎么改」—— 由自研 runner 执行，是运行时的真相；
 * - 本文件负责「是什么」—— 给查询提供类型，由 `drizzle-kit generate` 产出下一个迁移。
 *
 * ⚠️ 改结构必须两边同步：先改这里，跑 `pnpm db:generate` 产出迁移，再执行迁移。
 *
 * 全局约定（见 docs/数据库设计.md §1）：
 *   主键 TEXT + ULID · 时间 INTEGER（Unix 毫秒 UTC）· 布尔 INTEGER 0/1 · 枚举 TEXT
 */

/** 用户（单用户模式，保留表结构以便未来扩展） */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  /** scrypt 派生结果（hex） */
  passwordHash: text('password_hash').notNull(),
  /** 随机盐（hex） */
  passwordSalt: text('password_salt').notNull(),
  /** 算法标识，便于将来迁移 */
  passwordAlgo: text('password_algo').notNull().default('scrypt'),
  /** JSON：{ N, r, p, keylen }，按用户存储，升级成本参数不影响旧密码 */
  passwordParams: text('password_params').notNull(),
  displayName: text('display_name'),
  /** 头像占位文字（设计稿为单字母） */
  avatarText: text('avatar_text'),
  /** 图片头像的存储相对路径（相对 uploads，如 avatars/<ulid>.png）；null 表示未设置 */
  avatarUrl: text('avatar_url'),
  /*
   * 恢复码（忘记密码时凭它重置，保留全部数据）。
   *
   * 与密码同一套 scrypt 结构、同样只存哈希 —— 库里没有任何地方能还原出
   * 明文恢复码，这正是它比「密保问题」可靠的地方。
   * 重置成功后整组置空（一次性）；未设置时全为 null。
   */
  recoveryHash: text('recovery_hash'),
  recoverySalt: text('recovery_salt'),
  recoveryAlgo: text('recovery_algo'),
  recoveryParams: text('recovery_params'),
  /** 恢复码生成时间（Unix 毫秒）；null 表示未设置 */
  recoveryCreatedAt: integer('recovery_created_at'),
  lastLoginAt: integer('last_login_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** 登录会话 */
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** 只存 token 的 sha256：库泄露也无法伪造会话 */
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at').notNull(),
  rememberMe: integer('remember_me', { mode: 'boolean' }).notNull().default(false),
  lastSeenAt: integer('last_seen_at').notNull(),
  userAgent: text('user_agent'),
  ip: text('ip'),
  createdAt: integer('created_at').notNull(),
});

/** 设置（通用 KV，值一律 JSON 字符串） */
export const settings = sqliteTable('settings', {
  /** 点号路径键，如 appearance.theme */
  key: text('key').primaryKey(),
  /** JSON 字符串化的值 */
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

/** 标签（按模块隔离：todo / note / bookmark 各有独立字典） */
export const tags = sqliteTable(
  'tags',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** 所属模块（todo | note | bookmark）；同名标签可在不同模块各存在一个 */
    scope: text('scope').notNull(),
    /** 可选色，对应设计稿 .tag 的配色 */
    color: text('color'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    // 重名由数据库唯一约束兜底：并发创建时靠约束报冲突，比「先查再插」可靠。
    // 唯一性是 (scope, name) —— 隔离后同名标签在不同模块互不冲突
    uniqueIndex('uq_tags_scope_name').on(table.scope, table.name),
  ],
);

/** 待办 */
export const todos = sqliteTable(
  'todos',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description'),
    /** todo | doing | done */
    status: text('status').notNull().default('todo'),
    /** high | mid | low */
    priority: text('priority').notNull().default('mid'),
    /** 截止时间（Unix 毫秒）；NULL 表示无截止 */
    dueAt: integer('due_at'),
    completedAt: integer('completed_at'),
    /**
     * 父任务 id；非空表示子任务（只支持一层）。
     *
     * 自引用外键必须用返回 `AnySQLiteColumn` 的回调写法 ——
     * 直接写 `todos.id` 会命中「变量在初始化前被引用」的循环类型推导错误。
     */
    parentId: text('parent_id').references((): AnySQLiteColumn => todos.id, {
      onDelete: 'cascade',
    }),
    /** 手动排序位；同层内升序 */
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    // 主列表查询：未删除 + 状态 + 排序
    index('idx_todos_active').on(table.deletedAt, table.status, table.sortOrder),
    /**
     * 今日待办 / 逾期查询。
     *
     * 用**部分索引**：只覆盖「有截止时间且未删除」的行。
     * 绝大多数待办没有截止时间，全量索引里这些行纯属占位，白白增大索引体积
     * 与写入成本。见 docs/数据库设计.md §2.3。
     */
    index('idx_todos_due')
      .on(table.dueAt)
      .where(sql`due_at IS NOT NULL AND deleted_at IS NULL`),
    // 子任务加载
    index('idx_todos_parent').on(table.parentId),
  ],
);

/** 待办 ↔ 标签关联 */
export const todoTags = sqliteTable(
  'todo_tags',
  {
    todoId: text('todo_id')
      .notNull()
      .references(() => todos.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.todoId, table.tagId] }),
    index('idx_todo_tags_tag').on(table.tagId),
  ],
);

/** 笔记文件夹 */
export const noteFolders = sqliteTable(
  'note_folders',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** 父文件夹；当前只支持一层，保留字段以便扩展 */
    parentId: text('parent_id').references((): AnySQLiteColumn => noteFolders.id, {
      onDelete: 'cascade',
    }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_note_folders_parent').on(table.parentId, table.sortOrder)],
);

/** 笔记 */
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    /** 允许空标题：新建后未命名是正常状态 */
    title: text('title').notNull().default(''),
    /**
     * 所属文件夹；删除文件夹时置空而不是级联删除笔记 ——
     * 笔记是内容，文件夹只是组织手段，删文件夹不该丢内容。
     */
    folderId: text('folder_id').references(() => noteFolders.id, { onDelete: 'set null' }),
    contentMd: text('content_md').notNull().default(''),
    /** 纯文本摘要（保存时由 packages/core 计算，列表与搜索都用它） */
    excerpt: text('excerpt'),
    /** 字数：中文按字符、英文按单词 */
    wordCount: integer('word_count').notNull().default(0),
    isPinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
    pinnedAt: integer('pinned_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    index('idx_notes_folder').on(table.deletedAt, table.folderId),
    index('idx_notes_updated').on(table.deletedAt, table.updatedAt),
  ],
);

/** 笔记 ↔ 标签关联 */
export const noteTags = sqliteTable(
  'note_tags',
  {
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.noteId, table.tagId] }),
    index('idx_note_tags_tag').on(table.tagId),
  ],
);

/**
 * 全局搜索索引源表。
 *
 * ⚠️ `title` / `body` 存的是**已逐字切分**的文本（`个人工作台` → `个 人 工 作 台`），
 * 不是原始文本 —— FTS5 的 unicode61 分词器不切中文，必须在这里预处理。
 * 因此**展示用的标题与摘要一律回源表取**，不要拿这个表的字段直接渲染。
 *
 * FTS5 虚表 `search_fts` 无法用 drizzle 声明（它是虚拟表），
 * 由迁移文件手写，并通过触发器与之同步。
 */
export const searchIndex = sqliteTable(
  'search_index',
  {
    idxId: integer('idx_id').primaryKey({ autoIncrement: true }),
    /** note | todo | bookmark | file */
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    title: text('title').notNull().default(''),
    body: text('body').notNull().default(''),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_search_index').on(table.entityType, table.entityId),
    index('idx_search_index_entity').on(table.entityType, table.entityId),
  ],
);

/** 收藏分类 */
export const bookmarkCategories = sqliteTable(
  'bookmark_categories',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [uniqueIndex('uq_bookmark_categories_name').on(table.name)],
);

/** 收藏（网页 / 文章 / 资源） */
export const bookmarks = sqliteTable(
  'bookmarks',
  {
    id: text('id').primaryKey(),
    /** 规范化后的完整地址 */
    url: text('url').notNull(),
    /**
     * 去重键（由 packages/core 的 normalizeUrl 生成）。
     *
     * 唯一约束建在**全局**（不区分软删除）：删除后再收藏同一篇会撞冲突，
     * 此时接口返回 409 并提示「已在收藏夹中（可能已删除）」——
     * 比允许重复更符合直觉，也避免了「删掉再收藏，结果出现两条」。
     */
    urlKey: text('url_key').notNull(),
    /** 展示用域名（去 www） */
    domain: text('domain').notNull(),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    faviconUrl: text('favicon_url'),
    /** 所属分类；删除分类时置空（归入未分类），不删收藏 */
    categoryId: text('category_id').references(() => bookmarkCategories.id, {
      onDelete: 'set null',
    }),
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    /** none | ok | failed —— 抓取失败不阻塞创建，允许用户手填 */
    metaStatus: text('meta_status').notNull().default('none'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    uniqueIndex('uq_bookmarks_url_key').on(table.urlKey),
    index('idx_bookmarks_cat').on(table.deletedAt, table.categoryId, table.createdAt),
    // 星标筛选走部分索引：星标是少数，全量索引里大部分行纯属占位
    index('idx_bookmarks_star')
      .on(table.isStarred, table.createdAt)
      .where(sql`is_starred = 1 AND deleted_at IS NULL`),
  ],
);

/** 收藏 ↔ 标签关联 */
export const bookmarkTags = sqliteTable(
  'bookmark_tags',
  {
    bookmarkId: text('bookmark_id')
      .notNull()
      .references(() => bookmarks.id, { onDelete: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.bookmarkId, table.tagId] }),
    index('idx_bookmark_tags_tag').on(table.tagId),
  ],
);

/** 文件文件夹 */
export const fileFolders = sqliteTable(
  'file_folders',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    /** 父文件夹；非空表示子文件夹 */
    parentId: text('parent_id').references((): AnySQLiteColumn => fileFolders.id, {
      onDelete: 'cascade',
    }),
    /** 设计稿的「快捷文件夹」 */
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    /** NULL | 'month'：自动按月归档（如「截图」） */
    autoRule: text('auto_rule'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_file_folders_parent').on(table.parentId, table.sortOrder)],
);

/** 文件（附件） */
export const files = sqliteTable(
  'files',
  {
    id: text('id').primaryKey(),
    /** 所属文件夹；删除文件夹时置空（归入根目录），不删文件 */
    folderId: text('folder_id').references(() => fileFolders.id, { onDelete: 'set null' }),
    /**
     * 原始文件名（已净化）。
     *
     * ⚠️ 它**只用于展示与下载头**，绝不参与路径拼接 ——
     * 落盘路径完全由 id 与扩展名生成，这是防路径穿越的根本手段。
     */
    name: text('name').notNull(),
    /** 扩展名（小写、不含点） */
    ext: text('ext'),
    /** 真实类型（按文件头嗅探得出，不是客户端声明） */
    mime: text('mime'),
    /** 字节数 */
    size: integer('size').notNull().default(0),
    /** 相对 uploads 的路径，如 `2026/09/<ulid>.png` */
    storagePath: text('storage_path').notNull(),
    /** sha256：兼作完整性校验与「秒传」去重键 */
    checksum: text('checksum'),
    /** 图片 / PDF 的像素尺寸 */
    width: integer('width'),
    height: integer('height'),
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [
    /**
     * 同内容不重复存储（「秒传」）。
     *
     * ⚠️ 唯一约束是**全局**的，因此「同一个文件放进两个文件夹」做不到 ——
     * 这是设计稿的明确取舍（见 docs/数据库设计.md §2.6）。
     * 真需要多份时，把这里的 unique 去掉、保留它做查询索引即可，改动很小。
     *
     * SQLite 的唯一索引允许**多行 NULL**，所以没有 checksum 的历史数据不会互相冲突。
     */
    uniqueIndex('uq_files_checksum').on(table.checksum),
    index('idx_files_folder').on(table.deletedAt, table.folderId, table.createdAt),
    index('idx_files_ext').on(table.deletedAt, table.ext),
  ],
);

/** 番茄钟会话 */
export const pomodoroSessions = sqliteTable(
  'pomodoro_sessions',
  {
    id: text('id').primaryKey(),
    /** 关联任务；删除任务时置空（历史记录仍保留，只是不再关联） */
    todoId: text('todo_id').references(() => todos.id, { onDelete: 'set null' }),
    /** focus | short_break | long_break */
    phase: text('phase').notNull(),
    plannedSeconds: integer('planned_seconds').notNull(),
    /** 实际专注秒数；中断的会话也记它，但统计时不计入 */
    actualSeconds: integer('actual_seconds').notNull().default(0),
    startedAt: integer('started_at').notNull(),
    /** null 表示尚未结束（应用被强杀会留下这种记录） */
    endedAt: integer('ended_at'),
    completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
    interrupted: integer('interrupted', { mode: 'boolean' }).notNull().default(false),
    /**
     * 任务标题**快照**。
     *
     * 不靠 join 取当前标题：任务改名后，历史记录里的「在做什么」
     * 会跟着变成另一个名字，那等于篡改历史。
     */
    taskLabel: text('task_label'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    // 今日记录 / 每日统计：按开始时间倒序取
    index('idx_pomo_started').on(table.startedAt),
    // 按任务聚合专注时长。用部分索引排除「自由专注」（todo_id 为空）——
    // 这类记录在按任务聚合时永远用不上，不必进索引
    index('idx_pomo_todo')
      .on(table.todoId)
      .where(sql`todo_id IS NOT NULL`),
  ],
);

/** 今日心情（每天一条，以本地日期作为唯一键） */
export const moodEntries = sqliteTable(
  'mood_entries',
  {
    id: text('id').primaryKey(),
    /** 本地日期 `YYYY-MM-DD`；唯一键保证一天只有一条 */
    date: text('date').notNull(),
    /** great | good | okay | low | bad */
    mood: text('mood').notNull(),
    /** 一句话备注；null 表示没写 */
    note: text('note'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [uniqueIndex('uq_mood_entries_date').on(table.date)],
);

/**
 * 日程（单日事件）。
 *
 * 时刻是每天重复的 `HH:mm` 字符串，null 表示全天事件；
 * 日期用本地日键，因此跨时区同步不会把「明天 9 点」算成另一天。
 */
export const scheduleEntries = sqliteTable(
  'schedule_entries',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    /** work | meeting | personal | reminder | other */
    type: text('type').notNull().default('other'),
    /** 本地日期 `YYYY-MM-DD` */
    date: text('date').notNull(),
    /** 本地时刻 `HH:mm`；null 表示未指定 */
    startTime: text('start_time'),
    endTime: text('end_time'),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_schedule_entries_date').on(table.date, table.startTime)],
);

/**
 * 密码记录（本地库 + 界面默认隐藏）。
 *
 * 密码按原文存入本机 SQLite，不引入主密码加密流程；
 * 展示层默认以圆点遮蔽并提供显示/隐藏与复制按钮。
 */
export const passwordEntries = sqliteTable(
  'password_entries',
  {
    id: text('id').primaryKey(),
    /** 记录名，如「GitHub」「公司邮箱」 */
    title: text('title').notNull(),
    /** 账号 / 用户名；允许为空（如 Wi-Fi 密码） */
    username: text('username').notNull().default(''),
    /** 密码原文 */
    password: text('password').notNull(),
    /** website | app | email | finance | work | other */
    category: text('category').notNull().default('other'),
    /** 规范化后的 http(s) 地址；允许为空 */
    website: text('website').notNull().default(''),
    note: text('note').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_password_entries_updated').on(table.updatedAt)],
);

/** AI 对话会话 */
export const chatSessions = sqliteTable(
  'chat_sessions',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull().default('新对话'),
    /** 创建时的提供商/模型快照：换模型后历史仍能说清是哪个模型答的 */
    provider: text('provider'),
    model: text('model'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (table) => [index('idx_chat_sessions_updated').on(table.deletedAt, table.updatedAt)],
);

/** AI 对话消息 */
export const chatMessages = sqliteTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    /** system | user | assistant | tool */
    role: text('role').notNull(),
    content: text('content').notNull().default(''),
    /** 推理型模型的思考过程 */
    reasoning: text('reasoning'),
    /** ok | streaming | aborted | error */
    status: text('status').notNull().default('ok'),
    /**
     * 模型请求的工具调用（JSON 数组）。
     *
     * 存 JSON 而不是独立表：它总是整体读写、没有独立查询需求。
     * 但**写操作类工具的执行结果必须单独留痕**（见 tool_invocations）。
     */
    toolCalls: text('tool_calls'),
    /** `role='tool'` 时对应的调用 id */
    toolCallId: text('tool_call_id'),
    promptTokens: integer('prompt_tokens'),
    completionTokens: integer('completion_tokens'),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_chat_messages_session').on(table.sessionId, table.createdAt)],
);

/** AI 写操作留痕：支撑「二次确认」与「撤销」 */
export const toolInvocations = sqliteTable(
  'tool_invocations',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    toolName: text('tool_name').notNull(),
    /** 模型给的参数（JSON）。**未经校验**，执行前必须再走一次 Zod */
    arguments: text('arguments').notNull(),
    /** pending | confirmed | rejected | executed | failed */
    status: text('status').notNull(),
    /** 执行结果或失败原因（JSON） */
    result: text('result'),
    /** 撤销所需数据（JSON，如创建的实体 id） */
    undoPayload: text('undo_payload'),
    createdAt: integer('created_at').notNull(),
    resolvedAt: integer('resolved_at'),
  },
  (table) => [index('idx_tool_invocations_status').on(table.status, table.createdAt)],
);

/**
 * 用户已批准 AI 读取的**确切地址**。
 *
 * ## 为什么按「确切地址」而不是「域名」记忆
 *
 * 「这个站今天已允许」听起来更方便，但它会**重新打开数据外泄通道**
 * （见 docs/AI模块威胁模型.md §3.1）。原因是攻击者并不需要拥有域名：
 * 任何站点的**开放重定向**或**把查询参数回显出来**的端点都能当出口 ——
 *
 * ```
 * https://一个可信站点/redirect?to=攻击者      // 开放重定向
 * https://一个可信站点/search?q=<被偷的数据>   // 回显参数的页面
 * ```
 *
 * 而且外泄**只看请求有没有发出去，根本不看响应内容**，
 * 所以「那个页面会不会回显」都无所谓。
 * 一旦按域名记住了某个站，注入内容就能永久地借它把数据带出去。
 *
 * 按确切地址记忆则不会：外泄网址必然**携带数据**，因此必然与
 * 用户批准过的那一个不同 —— 于是仍然会问。
 * 被记住的是「同样的这次请求」，而不是「这个站」。
 *
 * ## 为什么带会话作用域
 *
 * 收益（模型对自己的追问重读同一页）几乎都发生在同一个会话内，
 * 而会话是有边界的。跨会话仍然重新询问：一个新对话可能是完全不同的意图，
 * 让上一个对话的授权在这里继续有效没有道理。
 */
export const webApprovals = sqliteTable(
  'web_approvals',
  {
    id: text('id').primaryKey(),
    /** 规范化的确切地址（同时用于展示，用户要能看见 AI 被允许读了什么） */
    url: text('url').notNull(),
    /**
     * `sha256(url)`。
     *
     * 单独存一份哈希是为了把唯一索引建在定长列上 ——
     * 直接给一个最长 2000 字符的文本列建索引，索引体积会大得没必要。
     */
    urlHash: text('url_hash').notNull(),
    /** 所属会话：批准不跨会话生效 */
    sessionId: text('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    approvedAt: integer('approved_at').notNull(),
    /** 过期时间（兜底清理用；真正的边界是会话作用域） */
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_web_approvals_scope').on(table.sessionId, table.urlHash),
    index('idx_web_approvals_expiry').on(table.expiresAt),
  ],
);

/**
 * 已读取网页的**正文缓存**。
 *
 * ## 它解决的是什么问题
 *
 * 上下文预算（`MODEL_CONTEXT_TOKENS`）远比一页正文小：正文上限 2 万字符，
 * 而预算按 28K tokens 算。长对话里，早先的工具结果会被 `truncateMessages`
 * 丢掉 —— 于是模型想追问同一页的细节时，**唯一的办法是重读那个地址**。
 *
 * 批准记忆让这次重读不再询问用户，但它仍然会重新抓一遍：
 * 多花一次网络往返、多给目标站点一次请求，而且拿到的很可能是同样的内容。
 *
 * ## 它带来的风险，以及对应的三条处理
 *
 * 缓存很快就会变成「用户看到的和实际页面对不上」的来源。因此：
 *
 * 1. **TTL 很短（5 分钟）**。会话内的追问通常发生在几分钟内；
 *    超过之后「这页现在是什么」比「省一次请求」更有价值。
 * 2. **必须可见**。卡片要写明「来自本次会话的缓存，未再访问该站点」——
 *    缓存不可见就会变成「它怎么读到的是旧内容」这类无法归因的问题。
 * 3. **撤销授权时一并清掉**。撤销的语义是「忘掉关于这个地址的一切」，
 *    留着正文等着被下次复用会让这个语义变得含糊。
 *
 * 作用域与批准一致（会话 + 确切地址）：两者的生命周期本来就该绑在一起，
 * 否则会出现「授权没了但缓存还在被用」这种绕开授权的路径。
 */
export const webPageCache = sqliteTable(
  'web_page_cache',
  {
    id: text('id').primaryKey(),
    /** 发起抓取时用的地址（与批准记录同一个键） */
    url: text('url').notNull(),
    /** `sha256(url)`：唯一索引建在定长列上 */
    urlHash: text('url_hash').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    /** 页面标题（回灌时要用它说明来源） */
    title: text('title').notNull(),
    /** 跟随跳转之后的最终地址 */
    finalUrl: text('final_url').notNull(),
    /** 域名 */
    domain: text('domain').notNull(),
    /** 提取出的正文 */
    content: text('content').notNull(),
    /** 是否曾因过长被截断 */
    truncated: integer('truncated', { mode: 'boolean' }).notNull().default(false),
    fetchedAt: integer('fetched_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_web_page_cache_scope').on(table.sessionId, table.urlHash),
    index('idx_web_page_cache_expiry').on(table.expiresAt),
  ],
);

/**
 * 通知中心。
 *
 * ## 为什么不做「未读数」计数列
 *
 * 直接 `COUNT(*) WHERE is_read = 0`。个人规模下不需要优化，
 * 而计数列与真实数据不一致（漏加一次、漏减一次）是**更难排查**的问题 ——
 * 那时界面上会有一个永远消不掉的红点，或者一条明明没读的通知不见了。
 *
 * ## 为什么存 `related_type` / `related_id` 而不是链接
 *
 * 通知要能点击跳转。存 id 而不是拼好的路径，是为了让前端决定跳法
 * （详情弹窗还是整页跳转），也避免日后路由一变，历史通知里的链接全部失效。
 */
export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    /** todo_due | todo_overdue | pomodoro_end | backup | system */
    type: text('type').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    /** todo | note | bookmark | file；为空表示这条通知不可跳转 */
    relatedType: text('related_type'),
    relatedId: text('related_id'),
    createdAt: integer('created_at').notNull(),
    readAt: integer('read_at'),
  },
  (table) => [
    /*
     * 三个索引都声明为**升序**。
     *
     * 设计稿里写的是 `created_at DESC`，但这里不需要 —— SQLite 会反向
     * 扫索引，`WHERE is_read = 0 ORDER BY created_at DESC` 照样走
     * (is_read, created_at) 这个索引。而且当前 drizzle 版本不接受
     * 索引列上的 `.desc()`（直接报错），写升序也省掉一个无用分歧。
     *
     * 未读列表是最高频的查询。
     */
    index('idx_notifications_unread').on(table.isRead, table.createdAt),
    // 全量列表与「按天分组」
    index('idx_notifications_time').on(table.createdAt),
    /*
     * 幂等去重会按 (type, related_id, 本地日) 查 —— 见 notifications.service.ts。
     * 没有这个索引，定时任务每 5 分钟就会全表扫一次去重检查。
     */
    index('idx_notifications_rel').on(table.type, table.relatedId, table.createdAt),
  ],
);

/**
 * AI 记忆条目：AI 助手长期记住的用户偏好、项目背景与常用约定。
 *
 * 与笔记刻意分开：记忆是**给 AI 用的小知识**（一句话一条、无排版、可随时增删），
 * 笔记是**给人看的文档**。混进笔记会造成「该记在哪」的分裂，
 * 也让「注入提示词」不得不先做一轮筛选。
 *
 * 每次对话开始时全量注入系统提示词（个人规模几十条，体积可忽略）；
 * 模型经 save_memory / delete_memory 维护，写操作走二次确认。
 */
export const aiMemories = sqliteTable(
  'ai_memories',
  {
    id: text('id').primaryKey(),
    content: text('content').notNull(),
    /** preference | project | fact | general */
    category: text('category').notNull().default('general'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_ai_memories_updated').on(table.updatedAt)],
);

/**
 * 实体向量：笔记/记忆的 embedding，`vector` 存 Float32Array 的原始字节。
 *
 * 检索在 JS 侧做暴力余弦相似度（几千条 × 几百维在毫秒级，见 docs/数据库设计.md §8.3），
 * 不引入 sqlite-vec 等原生扩展 —— 与「无原生依赖」原则一致。
 *
 * 主键含 `model`：换向量模型后旧向量留存，检索按当前模型过滤；
 * 全量重嵌完成前旧模型向量仍可用，不会出现「换模型 = 检索空白」。
 */
export const entityEmbeddings = sqliteTable(
  'entity_embeddings',
  {
    /** note | memory（后续可扩展到 bookmark 等） */
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    /** 生成向量所用模型（如 doubao-embedding） */
    model: text('model').notNull(),
    /** 向量维度（反序列化时校验，防止脏数据错位） */
    dim: integer('dim').notNull(),
    /** Float32Array 的原始字节（mode: 'buffer' 让查询类型是 Buffer） */
    vector: blob('vector', { mode: 'buffer' }).notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [primaryKey({ columns: [table.entityType, table.entityId, table.model] })],
);

/** 所有表类型（供 `drizzle({ schema })` 使用） */
export const schema = {
  users,
  sessions,
  settings,
  tags,
  todos,
  todoTags,
  noteFolders,
  notes,
  noteTags,
  searchIndex,
  bookmarkCategories,
  bookmarks,
  bookmarkTags,
  fileFolders,
  files,
  pomodoroSessions,
  moodEntries,
  scheduleEntries,
  passwordEntries,
  chatSessions,
  chatMessages,
  toolInvocations,
  webApprovals,
  webPageCache,
  notifications,
  aiMemories,
  entityEmbeddings,
};
