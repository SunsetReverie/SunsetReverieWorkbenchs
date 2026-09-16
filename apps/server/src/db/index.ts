import { drizzle } from 'drizzle-orm/node-sqlite';
import { getDatabase } from './client';

/**
 * Drizzle 客户端（`drizzle-orm/node-sqlite` 驱动）。
 *
 * ⚠️ 两个必须知道的 RC 差异（已实测确认，官方文档示例与实现不一致）：
 *
 * 1. **该驱动只存在于 Drizzle v1.0**（当前 `1.0.0-rc.4`）。
 *    稳定版 0.45.2 的 `exports` 里没有 `./node-sqlite`，因此 package.json 里
 *    写的是**精确版本**（不带 `^`）。
 *
 * 2. **不能再传 `schema` 配置项**。v1.0 的类型定义是
 *    `DrizzleSQLiteConfig = Omit<DrizzleConfig<..., TRelations>, 'schema'>` ——
 *    `schema` 被显式排除，照文档写 `drizzle({ client, schema })` 会直接类型报错。
 *    本项目不使用关系查询 API（`db.query.*`），因此直接传入表对象即可：
 *    `db.select().from(users)`，类型同样完整。
 *
 * 用 `ReturnType<typeof createDrizzle>` 推导类型而不是引用 Drizzle 导出的类型名：
 * RC 阶段类型名的稳定性没有保证，推导可以在升级时少踩一次坑。
 *
 * @returns Drizzle 客户端
 */
function createDrizzle() {
  return drizzle({ client: getDatabase() });
}

/** Drizzle 客户端类型 */
export type Db = ReturnType<typeof createDrizzle>;

/** 客户端单例 */
let instance: Db | null = null;

/**
 * 取得 Drizzle 客户端（懒初始化）。
 *
 * 前提：必须先调用 `openDatabase()` 建好底层连接。
 *
 * @returns Drizzle 客户端
 * @throws 底层连接尚未初始化时由 getDatabase() 抛出
 */
export function getDb(): Db {
  if (!instance) {
    instance = createDrizzle();
  }
  return instance;
}

/** 重置单例（重开连接或测试时调用） */
export function resetDb(): void {
  instance = null;
}

export {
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
} from './schema';
