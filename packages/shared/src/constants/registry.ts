import type { NAV_ENTRY_KEYS, QUICK_ENTRY_KEYS } from '../contracts/settings';

/**
 * 模块注册表（纯元数据层）。
 *
 * 这里只放「有哪些模块、叫什么、跳哪里、属于哪些设置枚举」。
 * 图标、色值、Vue 组件属于 UI 层，放在 apps/web/src/constants/modules.ts 和 tools.ts ——
 * shared 被服务端使用，不能依赖 Vue 或组件库。
 *
 * `NAV_ENTRY_KEYS` / `QUICK_ENTRY_KEYS` 仍是设置契约的 key 真源，
 * 这里只做引用，不另造一套枚举，避免用户偏好迁移。
 */

export type NavEntryKey = (typeof NAV_ENTRY_KEYS)[number];
export type QuickEntryKey = (typeof QUICK_ENTRY_KEYS)[number];

/** 工具箱工具 key（此前只在 ToolsView 内部使用，现收口到契约层） */
export const TOOL_KEYS = [
  'json',
  'regex',
  'base64',
  'timestamp',
  'uuid',
  'textstats',
  'color',
  'units',
  'httpstatus',
  'cron',
  'diff',
  'qrcode',
  'mdimage',
  'pdf',
  'img2pdf',
  'pdf2img',
  'imgcompress',
] as const;
export type ToolKey = (typeof TOOL_KEYS)[number];
export type ToolCategory = 'dev' | 'office' | 'design';

/** 一个模块的纯元数据 */
export interface ModuleMeta {
  /** 注册表内唯一 id；侧栏与快捷入口的 key 可能不同，因此不能只用一个 key */
  id: string;
  label: string;
  /** 规范路由（不带 query），供侧栏与命令面板使用 */
  to: string;
  navKey?: NavEntryKey;
  quickKey?: QuickEntryKey;
  /** 仪表盘入口文案可与侧栏不同（如「笔记文档」→「写笔记」） */
  quickLabel?: string;
  /** 快捷入口可带 query（如新建笔记） */
  quickTo?: string;
  navBadge?: string;
  navBadgeTone?: 'primary' | 'danger';
  /** 默认进入命令面板跳转组；纯 UI 快捷入口重复项可关掉 */
  palette?: boolean;
}

/**
 * 全量模块元数据。
 *
 * 顺序按侧栏优先；仪表盘会按 `dashboard.quickEntries` 的设置顺序重新排列，
 * 所以这里的快捷入口排列顺序不影响用户看到的顺序。
 */
const MODULE_DEFINITIONS = [
  { id: 'dashboard', label: '仪表盘', to: '/dashboard', navKey: 'dashboard' },
  { id: 'dev-ui', label: '组件预览', to: '/dev/ui', navKey: 'dev-ui' },
  { id: 'todos', label: '待办事项', to: '/todos', navKey: 'todos' },
  {
    id: 'notes',
    label: '笔记文档',
    to: '/notes',
    navKey: 'notes',
    quickKey: 'notes',
    quickLabel: '写笔记',
    quickTo: '/notes?new=1',
  },
  {
    id: 'favorites',
    label: '收藏夹',
    to: '/bookmarks',
    quickKey: 'favorites',
    // 与 nav 的 bookmarks 同路由，命令面板不重复展示
    palette: false,
  },
  { id: 'bookmarks', label: '收藏夹', to: '/bookmarks', navKey: 'bookmarks' },
  {
    id: 'files',
    label: '文件管理',
    to: '/files',
    navKey: 'files',
    quickKey: 'files',
    quickLabel: '文件',
  },
  {
    id: 'ai',
    label: 'AI 助手',
    to: '/ai',
    navKey: 'ai',
    quickKey: 'ai',
    quickLabel: '问 AI',
    navBadge: 'New',
    navBadgeTone: 'primary',
  },
  { id: 'pomodoro', label: '番茄钟', to: '/pomodoro', navKey: 'pomodoro', quickKey: 'pomodoro' },
  { id: 'mood', label: '今日心情', to: '/mood', navKey: 'mood', quickKey: 'mood' },
  { id: 'schedule', label: '日程', to: '/schedule', navKey: 'schedule', quickKey: 'schedule' },
  { id: 'almanac', label: '万年历', to: '/almanac', navKey: 'almanac', quickKey: 'almanac' },
  {
    id: 'password',
    label: '密码管理器',
    to: '/password',
    navKey: 'password',
    quickKey: 'password',
  },
  { id: 'tools', label: '工具箱', to: '/tools', navKey: 'tools', quickKey: 'tools' },
  { id: 'stats', label: '数据看板', to: '/stats', navKey: 'stats', quickKey: 'stats' },
  { id: 'notifications', label: '通知中心', to: '/notifications', navKey: 'notifications' },
  { id: 'settings', label: '设置', to: '/settings', navKey: 'settings' },
  { id: 'quick-entries', label: '快捷入口', to: '/dashboard' },
] as const satisfies readonly ModuleMeta[];

/** 注册表条目：id 保留字面量联合，其余字段按 ModuleMeta 宽类型读取 */
export type ModuleId = (typeof MODULE_DEFINITIONS)[number]['id'];
export type RegisteredModule = Omit<ModuleMeta, 'id'> & { id: ModuleId };

/**
 * 对外使用统一条目类型，避免调用方在原始字面量联合上读取可选字段时被收窄；
 * 具体 id 字面量仍保留，供 UI 层做图标映射。
 */
export const MODULE_ENTRIES: readonly RegisteredModule[] = MODULE_DEFINITIONS;

/** 工具元数据（组件与色值留给 UI 层叠加） */
export interface ToolMeta {
  key: ToolKey;
  name: string;
  desc: string;
  category: ToolCategory;
}

export const TOOL_META = [
  { key: 'json', name: 'JSON 格式化', desc: '校验 · 压缩 · 格式化', category: 'dev' },
  { key: 'regex', name: '正则测试', desc: '实时匹配 · 分组高亮', category: 'dev' },
  { key: 'base64', name: 'Base64 编解码', desc: '文本互转 · URL 安全', category: 'dev' },
  { key: 'timestamp', name: '时间戳转换', desc: '秒 / 毫秒 ↔ 日期', category: 'office' },
  { key: 'uuid', name: 'UUID 生成器', desc: 'v4 · 批量生成复制', category: 'dev' },
  { key: 'textstats', name: '字数统计', desc: '字数 · 单字频次 · 行数', category: 'office' },
  { key: 'color', name: '颜色工具', desc: 'HEX / RGB / HSL 转换', category: 'design' },
  { key: 'units', name: '单位换算', desc: '长度 · 重量 · 温度 · 数据量', category: 'office' },
  { key: 'httpstatus', name: 'HTTP 状态码', desc: '语义 · 常见成因与排查建议', category: 'dev' },
  { key: 'cron', name: 'Cron 表达式解析', desc: '中文描述 · 下次执行时间', category: 'dev' },
  { key: 'diff', name: '文本 Diff 对比', desc: '逐行差异 · 自动折叠未变行', category: 'dev' },
  { key: 'qrcode', name: '二维码生成', desc: '文本 / 链接 · 导出 SVG / PNG', category: 'office' },
  {
    key: 'mdimage',
    name: 'Markdown 导出图片',
    desc: '分享长图 · 与预览同款排版',
    category: 'office',
  },
  { key: 'pdf', name: 'PDF 整理', desc: '合并 · 提取 / 删页', category: 'office' },
  { key: 'img2pdf', name: '图片转 PDF', desc: '多图合成 · 原尺寸 / A4', category: 'office' },
  {
    key: 'pdf2img',
    name: 'PDF 转图片',
    desc: '逐页导出 PNG / JPG · 可选清晰度',
    category: 'office',
  },
  {
    key: 'imgcompress',
    name: '图片压缩',
    desc: '质量 / 尺寸可调 · 批量打包下载',
    category: 'design',
  },
] as const satisfies readonly ToolMeta[];
