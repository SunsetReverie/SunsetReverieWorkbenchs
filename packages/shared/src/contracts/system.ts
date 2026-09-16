import { z } from 'zod';

/**
 * 系统信息与备份契约。
 *
 * 这些内容**不属于设置**（设置是用户可改的偏好），而是「这台机器上的运行事实」：
 * 数据目录在哪、占了多少空间、Key 配没配。因此单独一组，只读。
 */

/** 备份包里的 manifest（恢复时的校验依据） */
export const BackupManifest = z.object({
  version: z.string(),
  createdAt: z.number().int(),
  /** 各业务表行数，用于恢复前后对账 */
  counts: z.record(z.string(), z.number().int()),
  /** app.db 快照的 sha256 */
  dbSha256: z.string(),
  dbBytes: z.number().int(),
  filesCount: z.number().int(),
  filesBytes: z.number().int(),
});
export type BackupManifest = z.infer<typeof BackupManifest>;

/** 一个备份条目 */
export const BackupEntry = z.object({
  /** 文件名（如 `workbench-20260916T101500.tar.gz`） */
  name: z.string(),
  /** 包大小（字节） */
  bytes: z.number().int().nonnegative(),
  /** 创建时间（Unix 毫秒） */
  createdAt: z.number().int(),
  /**
   * manifest 内容。
   *
   * 列表接口**不解析它**（要解开每个 tar.gz 才能读到，代价太高），
   * 因此这里是 null；只有刚创建完的那一条会带上。
   */
  manifest: BackupManifest.nullable(),
});
export type BackupEntry = z.infer<typeof BackupEntry>;

/** 存储占用 */
export const StorageUsage = z.object({
  /** 数据库文件字节数（含 -wal） */
  databaseBytes: z.number().int().nonnegative(),
  /** 附件字节数 */
  uploadsBytes: z.number().int().nonnegative(),
  /** 备份字节数 */
  backupsBytes: z.number().int().nonnegative(),
  /** 附件文件数 */
  uploadsCount: z.number().int().nonnegative(),
  /** 备份份数 */
  backupsCount: z.number().int().nonnegative(),
  /** 回收站中的文件数 */
  trashedCount: z.number().int().nonnegative(),
});
export type StorageUsage = z.infer<typeof StorageUsage>;

/** 系统信息（设置页「数据与备份」面板用） */
export const SystemInfo = z.object({
  /** 数据根目录绝对路径 */
  dataDir: z.string(),
  /** 附件目录绝对路径 */
  uploadsDir: z.string(),
  /** 备份目录绝对路径 */
  backupsDir: z.string(),
  /** 当前数据库路径 */
  databasePath: z.string(),
  /** 监听地址（用于确认「只监听本机」） */
  host: z.string(),
  port: z.number().int(),
  /** 运行模式 */
  nodeEnv: z.string(),
  /** AI 提供商与模型（Key 只返回掩码） */
  aiProvider: z.string(),
  aiModel: z.string(),
  /** 形如 `****a1b2`；未配置时为 `(未配置)` */
  aiApiKeyMasked: z.string(),
  /** 存储占用 */
  storage: StorageUsage,
  /**
   * 自动备份的调度状态。
   *
   * 让「配置了自动备份」这件事**可见**：只有一个开关而没有下文，
   * 用户无法判断它到底有没有在跑、下次什么时候跑。
   */
  backupSchedule: z.object({
    enabled: z.boolean(),
    frequency: z.string(),
    /** 上次备份时间；从未备份为 null */
    lastBackupAt: z.number().int().nullable(),
    /** 下一次预计执行时间；未启用为 null */
    nextBackupAt: z.number().int().nullable(),
    /** 是否有备份正在执行 */
    running: z.boolean(),
  }),
});
export type SystemInfo = z.infer<typeof SystemInfo>;

/** 备份结果 */
export const BackupResult = z.object({
  /** 刚创建的备份 */
  entry: BackupEntry,
  /** 因超出保留份数而被清理的旧备份 */
  pruned: z.array(z.string()),
  /** 当前备份目录文件数 */
  total: z.number().int().nonnegative(),
});
export type BackupResult = z.infer<typeof BackupResult>;

/** 可在文件管理器中打开的目录 */
export const REVEALABLE_DIRS = ['dataDir', 'uploadsDir', 'backupsDir'] as const;

/** 打开目录入参 */
export const RevealInput = z.object({
  /**
   * 目标目录的**枚举名**，而不是路径。
   *
   * 这是刻意的：接口若接受任意路径，就成了「让服务端在用户机器上打开任何目录」
   * 的入口；换成枚举后，能打开的范围由服务端代码固定，前端无法扩大它。
   */
  target: z.enum(REVEALABLE_DIRS),
});
export type RevealInput = z.infer<typeof RevealInput>;

/** 清空数据入参（危险操作） */
export const ResetDataInput = z.object({
  /**
   * 二次确认口令。
   *
   * 要求前端让用户**手动输入**这两个字，而不是点一个「确认」按钮 ——
   * 后者的成本太低，误触和手滑都会真的清库。
   */
  confirm: z.literal('清空'),
});
export type ResetDataInput = z.infer<typeof ResetDataInput>;

/** 清空数据结果 */
export const ResetDataResult = z.object({
  /** 执行前强制生成的备份文件名（回滚用） */
  backupName: z.string(),
  /** 各表被删除的行数 */
  deleted: z.record(z.string(), z.number().int()),
  /** 被清理的附件文件数 */
  removedFiles: z.number().int(),
});
export type ResetDataResult = z.infer<typeof ResetDataResult>;
