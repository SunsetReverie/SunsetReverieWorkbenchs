/**
 * 自动备份的判定策略（纯函数，不碰 IO）。
 *
 * 抽出来的理由：这段逻辑只有几行，但**每一条边界都会静默出错** ——
 * 忘了判断「是否启用」会让关闭了自动备份的用户照样被打包；
 * 间隔算错会让它每次检查都备份一遍；
 * 把「从未备份过」当成「刚备份过」则会让新用户永远等不到第一份备份。
 * 纯函数才能把这些边界逐条钉住。
 */

/** 一天的毫秒数 */
const DAY_MS = 24 * 60 * 60 * 1000;

/** 频率 → 间隔（毫秒） */
const INTERVALS: Record<string, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
};

/**
 * 取某个频率对应的间隔。
 *
 * @param frequency 频率（`daily` / `weekly`）
 * @returns 毫秒；未知频率按每天处理（宁可多备份，也不要因为配置值异常而永不备份）
 */
export function backupIntervalMs(frequency: string): number {
  return INTERVALS[frequency] ?? DAY_MS;
}

/** 判定入参 */
export interface BackupDecisionInput {
  /** 是否启用自动备份 */
  enabled: boolean;
  /** 频率 */
  frequency: string;
  /** 上次备份时间；从未备份为 null */
  lastBackupAt: number | null;
  /** 当前时间 */
  now: number;
}

/**
 * 判断此刻是否应当执行自动备份。
 *
 * 用「距上次备份的间隔」而不是「每天几点」：这是本地应用，
 * 机器不保证在某个时刻是开着的 —— 固定时刻的话，
 * 那一刻关机就永远轮不到备份。
 *
 * @param input 判定入参
 * @returns 是否应当备份
 */
export function shouldAutoBackup(input: BackupDecisionInput): boolean {
  if (!input.enabled) return false;

  // 从未备份过 → 立刻做一份。把 null 当成「刚备份过」会让新用户永远等不到第一份
  if (input.lastBackupAt === null) return true;

  return input.now - input.lastBackupAt >= backupIntervalMs(input.frequency);
}

/**
 * 取下一次自动备份的时间点。
 *
 * @param input 判定入参
 * @returns 时间戳；未启用时为 null；从未备份时为 `now`（表示随时可做）
 */
export function nextBackupAt(input: BackupDecisionInput): number | null {
  if (!input.enabled) return null;
  if (input.lastBackupAt === null) return input.now;

  return input.lastBackupAt + backupIntervalMs(input.frequency);
}
