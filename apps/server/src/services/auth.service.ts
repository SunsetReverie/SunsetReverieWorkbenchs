import { createHash, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { MultipartFile } from '@fastify/multipart';
import { API_PREFIX, ERROR_CODES, SESSION_TOKEN, type CurrentUser } from '@workbench/shared';
import {
  extensionOf,
  mimeForExtension,
  sanitizeFileName,
  sniffKind,
  type SniffedKind,
} from '@workbench/core';
import { AppError } from '../lib/errors';
import { drain } from '../lib/multipart';
import { hashPassword, parsePasswordParams, verifyPassword } from '../lib/password';
import {
  formatRecoveryCode,
  generateRecoveryCode,
  normalizeRecoveryCode,
} from '../lib/recovery-code';
import * as sessionRepo from '../repositories/session.repo';
import * as userRepo from '../repositories/user.repo';
import { commitFile, removeStoredFile, resolveStoragePath, saveToTemp } from '../lib/storage';
import { ulid } from '../lib/ulid';
import { getSettings } from './settings.service';

/** 一天的毫秒数 */
const DAY_MS = 86_400_000;

/** 连续失败多少次后开始退避 */
const MAX_FAILURES = 5;

/** 退避上限（毫秒） */
const MAX_BACKOFF_MS = 60_000;

/** 刷新 lastSeenAt 的最小间隔：避免每个请求都写一次库 */
const TOUCH_INTERVAL_MS = 5 * 60_000;

/**
 * 登录失败退避表。
 *
 * 放在进程内存里就够：单用户、单进程、无横向扩展。
 * 若将来多进程，这里要换成数据库或 Redis —— 但那时架构本来就该重估。
 */
const loginFailures = new Map<string, { count: number; nextAllowedAt: number }>();

/**
 * 计算 token 的 sha256（库内只存这个值）。
 *
 * @param token 明文 token
 * @returns sha256 的 hex 表示
 */
function hashToken(token: string): string {
  return createHash(SESSION_TOKEN.HASH).update(token).digest('hex');
}

/**
 * 生成会话 token（256 位随机）。
 *
 * @returns hex 编码的 token
 */
function generateToken(): string {
  return randomBytes(SESSION_TOKEN.BYTES).toString('hex');
}

/**
 * 把用户行映射为对外的 CurrentUser。
 *
 * 映射放在 service 而不是 repo：repo 只认表结构，对外 DTO 属于契约层。
 *
 * @param row 用户行
 * @returns 对外的用户信息（不含密码相关字段）
 */
export function toCurrentUser(row: userRepo.UserRow): CurrentUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatarText: row.avatarText,
    // URL 带上 updatedAt 作版本参数：换头像后浏览器缓存自动失效，不用手动清
    avatarUrl: row.avatarUrl ? `${API_PREFIX}/auth/avatar?v=${row.updatedAt}` : null,
    lastLoginAt: row.lastLoginAt,
  };
}

/**
 * 更新个人信息（昵称与头像字符）。
 *
 * @param userId 用户 id
 * @param input 已通过契约校验的字段（这里只做 trim 后的兜底）
 * @returns 更新后的用户信息
 */
export function updateProfile(
  userId: string,
  input: { displayName: string; avatarText: string },
): CurrentUser {
  const patch = {
    displayName: input.displayName.trim(),
    avatarText: input.avatarText.trim(),
  };
  userRepo.updateProfile(userId, patch);
  const row = userRepo.findById(userId);
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');
  return toCurrentUser(row);
}

/** 头像单文件上限：2 MB。头像最终只以几十像素展示，原图没必要收太大 */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/**
 * 头像允许的嗅探类型。
 *
 * 刻意**不含 svg**：它是 XML、可内嵌脚本，而头像是内联渲染的图片，
 * 一旦被注入就是存储型 XSS。位图四件套（png/jpeg/gif/webp）足够覆盖头像场景。
 */
const AVATAR_SNIFFED: ReadonlySet<SniffedKind> = new Set(['png', 'jpeg', 'gif', 'webp']);

/** 头像在 uploads 下的专属目录（与文件模块的 YYYY/MM 目录隔离，互不干扰） */
const AVATAR_DIR = 'avatars';

/**
 * 上传并启用图片头像。
 *
 * 顺序与文件模块一致：临时文件（边写边嗅探）→ 改名到正式位置 → 更新数据库 → 清理旧头像。
 * 任何一步失败都不会出现「数据库指向不存在的文件」；最后一步失败最多留下一个孤儿文件，
 * 不会影响正确性。
 *
 * @param userId 用户 id
 * @param part multipart 的文件部分（字段名由路由层约定）
 * @returns 更新后的用户信息（avatarUrl 已指向新头像）
 * @throws AppError(FILE_TYPE_NOT_ALLOWED) 扩展名或文件内容不是允许的图片类型
 * @throws AppError(FILE_TOO_LARGE) 超过 2 MB 上限
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function updateAvatar(userId: string, part: MultipartFile): Promise<CurrentUser> {
  const displayName = sanitizeFileName(part.filename ?? '');
  const ext = extensionOf(displayName);
  if (!ext || !['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
    await drain(part.file);
    throw new AppError(ERROR_CODES.FILE_TYPE_NOT_ALLOWED, '头像仅支持 PNG / JPG / GIF / WebP');
  }

  const now = Date.now();
  const saved = await saveToTemp(part.file, {
    maxBytes: MAX_AVATAR_BYTES,
    // 扩展名只是声明，内容嗅探才是真相：防止把任意文件改名为 .png 混进来
    validateHead: (head) => {
      const sniffed = sniffKind(head);
      if (!AVATAR_SNIFFED.has(sniffed)) {
        throw new AppError(ERROR_CODES.FILE_TYPE_NOT_ALLOWED, '文件内容不是支持的图片格式');
      }
    },
  }).catch((error: unknown) => {
    if (error instanceof AppError) throw error;
    if (error instanceof Error && error.message.startsWith('FILE_TOO_LARGE:')) {
      throw new AppError(ERROR_CODES.FILE_TOO_LARGE, '头像不能超过 2 MB');
    }
    throw error;
  });

  // multipart 命中 fileSize 时流被静默截断，必须显式检查这个标记
  if (part.file.truncated === true) {
    await rm(saved.tempPath, { force: true }).catch(() => undefined);
    throw new AppError(ERROR_CODES.FILE_TOO_LARGE, '头像不能超过 2 MB');
  }

  const row = userRepo.findById(userId);
  if (!row) {
    await rm(saved.tempPath, { force: true }).catch(() => undefined);
    throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');
  }

  const storagePath = `${AVATAR_DIR}/${ulid(now)}.${ext}`;
  try {
    await commitFile(saved.tempPath, storagePath);
  } catch {
    await rm(saved.tempPath, { force: true }).catch(() => undefined);
    throw new AppError(ERROR_CODES.STORAGE_ERROR, '头像保存失败');
  }

  userRepo.updateProfile(userId, { avatarUrl: storagePath });

  // 旧头像文件此时已无引用，删掉；失败不影响结果（只是多一个孤儿文件）
  if (row.avatarUrl) await removeStoredFile(row.avatarUrl);

  const updated = userRepo.findById(userId);
  if (!updated) throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');
  return toCurrentUser(updated);
}

/**
 * 移除图片头像（回退到字符头像）。
 *
 * @param userId 用户 id
 * @returns 更新后的用户信息（avatarUrl 为 null）
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function clearAvatar(userId: string): Promise<CurrentUser> {
  const row = userRepo.findById(userId);
  if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');

  const previous = row.avatarUrl;
  userRepo.updateProfile(userId, { avatarUrl: null });
  if (previous) await removeStoredFile(previous);

  return toCurrentUser({ ...row, avatarUrl: null });
}

/**
 * 读取头像文件的落盘信息（供路由层回流文件流）。
 *
 * @param userId 用户 id
 * @returns 绝对路径与 MIME 类型
 * @throws AppError(NOT_FOUND) 尚未设置头像
 */
export function avatarFile(userId: string): { absolutePath: string; mime: string } {
  const row = userRepo.findById(userId);
  if (!row?.avatarUrl) throw new AppError(ERROR_CODES.NOT_FOUND, '尚未设置头像');
  return {
    absolutePath: resolveStoragePath(row.avatarUrl),
    mime: mimeForExtension(extensionOf(row.avatarUrl)),
  };
}

/**
 * 检查该来源是否处于登录退避期。
 *
 * @param key 退避键（通常是客户端 IP）
 * @throws AppError(TOO_MANY_REQUESTS) 处于退避期时抛出，并附带剩余秒数
 */
function assertNotThrottled(key: string): void {
  const record = loginFailures.get(key);
  if (!record || record.count < MAX_FAILURES) return;

  const remaining = record.nextAllowedAt - Date.now();
  if (remaining > 0) {
    const seconds = Math.ceil(remaining / 1000);
    throw new AppError(ERROR_CODES.TOO_MANY_REQUESTS, `登录尝试过于频繁，请 ${seconds} 秒后再试`);
  }
}

/**
 * 记录一次登录失败，并按次数做指数退避。
 *
 * @param key 退避键
 */
function recordFailure(key: string): void {
  const record = loginFailures.get(key) ?? { count: 0, nextAllowedAt: 0 };
  record.count += 1;

  if (record.count >= MAX_FAILURES) {
    const over = record.count - MAX_FAILURES;
    const backoff = Math.min(1000 * 2 ** over, MAX_BACKOFF_MS);
    record.nextAllowedAt = Date.now() + backoff;
  }

  loginFailures.set(key, record);
}

/**
 * 清除某个来源的失败记录（登录成功后调用）。
 *
 * @param key 退避键
 */
function clearFailures(key: string): void {
  loginFailures.delete(key);
}

/** 登录入参 */
export interface LoginInput {
  /** 明文密码 */
  password: string;
  /** 是否记住我（决定会话有效期与 Cookie 是否带 Max-Age） */
  rememberMe: boolean;
  /** 客户端 User-Agent，仅用于排查 */
  userAgent?: string | null;
  /** 客户端 IP，同时用作退避键 */
  ip?: string | null;
}

/** 登录结果 */
export interface LoginOutput {
  /** 明文 token（只在此刻存在，库里存的是哈希） */
  token: string;
  /** 会话过期时间（Unix 毫秒） */
  expiresAt: number;
  /** Cookie 的 Max-Age（秒）；null 表示会话 Cookie（关闭浏览器即失效） */
  maxAgeSeconds: number | null;
  /** 当前用户 */
  user: CurrentUser;
}

/** 未填写显示名称时的默认名（与 `pnpm init-user` 保持一致） */
const DEFAULT_DISPLAY_NAME = '本地用户';

/**
 * 是否已完成初始化（是否已存在本地账户）。
 *
 * @returns true 表示可以正常登录；false 表示前端应先引导用户到初始化页
 */
export function isInitialized(): boolean {
  return userRepo.countUsers() > 0;
}

/**
 * 建立会话并组出登录产物。
 *
 * 由「登录」与「首次初始化后自动登录」两处共用 —— 会话有效期策略必须同源，
 * 否则会出现「初始化进来是 30 天、手动登录只有 1 天」这种说不清的行为差异。
 *
 * @param user 用户行
 * @param meta 会话元信息（UA / IP）
 * @param rememberMe 是否记住我（决定有效期与是否写 Max-Age）
 * @returns 明文 token、过期时间与用户信息
 */
function createSession(
  user: userRepo.UserRow,
  meta: { userAgent?: string | null; ip?: string | null },
  rememberMe: boolean,
): LoginOutput {
  // 会话有效期：记住我走设置里的天数，否则固定 1 天且不写 Max-Age（关浏览器即失效）
  const sessionDays = getSettings()['security.sessionDays'];
  const ttlDays = rememberMe ? (sessionDays === 0 ? 365 : sessionDays) : 1;
  const now = Date.now();
  const expiresAt = now + ttlDays * DAY_MS;

  const token = generateToken();
  sessionRepo.create({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    rememberMe,
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
  });

  userRepo.updateLastLoginAt(user.id, now);

  return {
    token,
    expiresAt,
    maxAgeSeconds: rememberMe ? ttlDays * 86_400 : null,
    user: toCurrentUser({ ...user, lastLoginAt: now }),
  };
}

/**
 * 首次初始化：创建本地账户并**直接登录**。
 *
 * 这是**无鉴权**接口，因此有一条不能动摇的约束：
 * **只在零用户时可用** —— 若允许「已初始化后继续创建」，任何能访问本机端口的人
 * 都能把自己加成账户（本项目只监听 127.0.0.1，但约束仍必须写在后端，
 * 不能依赖「反正别人访问不到」）。
 *
 * 并发处理：密码哈希（scrypt）是异步的，若把「查数量」放在 `await` 之前，
 * 两个并发请求会双双通过检查、创建出两个账户 —— 而单用户模型下
 * `findByUsername('local')` 的结果将不再确定。所以顺序刻意是：
 * **先把最慢的哈希算完，再进入纯同步的「查数 + 插入」临界区**。
 *
 * @param input 初始化入参（显示名称与密码，已过契约校验）
 * @param meta 会话元信息（UA / IP），用于初始化后那一次自动登录
 * @returns 与登录一致的会话产物（前端拿到即可直接进主界面）
 * @throws AppError(CONFLICT) 已存在账户（含并发请求抢先完成的情况）
 */
export async function createInitialUser(
  input: { displayName: string; password: string },
  meta: { userAgent?: string | null; ip?: string | null } = {},
): Promise<LoginOutput> {
  const hashed = await hashPassword(input.password);

  if (userRepo.countUsers() > 0) {
    throw new AppError(ERROR_CODES.CONFLICT, '本地账户已存在，请直接登录');
  }

  const displayName = input.displayName.trim() || DEFAULT_DISPLAY_NAME;
  const user = userRepo.create({
    username: 'local',
    passwordHash: hashed.hash,
    passwordSalt: hashed.salt,
    passwordAlgo: hashed.algo,
    passwordParams: JSON.stringify(hashed.params),
    displayName,
    // 头像占位文字取显示名首字（设计稿为单字母）
    avatarText: displayName.slice(0, 1).toUpperCase(),
  });

  // 刚设完密码不该立刻又被要求登录，这里按「记住我」建立会话
  return createSession(user, meta, true);
}

/**
 * 登录。
 *
 * 安全细节：
 * - 失败信息统一为「密码错误」，不区分「用户不存在」与「密码不对」；
 * - 未创建账户时给出明确指引（这是本地应用，说明比保密更重要）；
 * - 连续失败按指数退避，避免被脚本暴力尝试。
 *
 * @param input 登录入参
 * @returns token、过期时间与用户信息
 * @throws AppError(INVALID_PASSWORD) 密码错误
 * @throws AppError(TOO_MANY_REQUESTS) 处于退避期
 * @throws AppError(NOT_FOUND) 尚未创建账户
 */
export async function login(input: LoginInput): Promise<LoginOutput> {
  const throttleKey = input.ip ?? 'local';
  assertNotThrottled(throttleKey);

  if (userRepo.countUsers() === 0) {
    // 正常路径下前端会先探测初始化状态并引导到初始化页，走到这里多半是
    // 「开着登录页的标签，账户却在另一个标签里刚被建好/清空」这类时序问题 ——
    // 指引文案因此指向刷新而不是命令行（命令行方式仍然保留）。
    throw new AppError(ERROR_CODES.NOT_FOUND, '尚未初始化本地账户，请刷新页面完成初始化');
  }

  const user = userRepo.findByUsername('local');
  if (!user) {
    recordFailure(throttleKey);
    // 与下方「密码不对」用同一个码：不让「用户不存在」这个信息泄露出去
    throw new AppError(ERROR_CODES.INVALID_PASSWORD, '密码错误');
  }

  const ok = await verifyPassword(input.password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    algo: user.passwordAlgo,
    params: parsePasswordParams(user.passwordParams),
  });

  if (!ok) {
    recordFailure(throttleKey);
    throw new AppError(ERROR_CODES.INVALID_PASSWORD, '密码错误');
  }

  clearFailures(throttleKey);

  return createSession(user, { userAgent: input.userAgent, ip: input.ip }, input.rememberMe);
}

/** 会话校验结果 */
export interface AuthenticatedContext {
  /** 当前用户 */
  user: CurrentUser;
  /** 会话 id（改密码时用于保留当前会话） */
  sessionId: string;
}

/**
 * 用 token 换取当前登录用户。
 *
 * @param token Cookie 中的明文 token
 * @returns 登录上下文；token 无效或已过期时返回 null
 */
export function authenticate(token: string | undefined): AuthenticatedContext | null {
  if (!token) return null;

  const tokenHash = hashToken(token);
  const now = Date.now();
  const session = sessionRepo.findValidByTokenHash(tokenHash, now);
  if (!session) return null;

  const user = userRepo.findById(session.userId);
  if (!user) {
    // 用户被删但会话残留（理论上被外键级联清掉了），兜底清理
    sessionRepo.deleteByTokenHash(tokenHash);
    return null;
  }

  // 节流地刷新最后活跃时间，顺带做滑动续期的基础数据
  if (now - session.lastSeenAt > TOUCH_INTERVAL_MS) {
    sessionRepo.touch(session.id, now);
  }

  return { user: toCurrentUser(user), sessionId: session.id };
}

/**
 * 登出（销毁当前会话）。
 *
 * @param token Cookie 中的明文 token
 */
export function logout(token: string | undefined): void {
  if (!token) return;
  sessionRepo.deleteByTokenHash(hashToken(token));
}

/**
 * 校验当前用户密码（用于自动锁定后的解锁）。
 *
 * @param userId 用户 id
 * @param password 明文密码
 * @returns 是否匹配
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function verifyCurrentPassword(userId: string, password: string): Promise<boolean> {
  const user = userRepo.findById(userId);
  if (!user) throw new AppError(ERROR_CODES.NOT_FOUND, '用户不存在');

  return verifyPassword(password, {
    hash: user.passwordHash,
    salt: user.passwordSalt,
    algo: user.passwordAlgo,
    params: parsePasswordParams(user.passwordParams),
  });
}

/**
 * 修改密码。
 *
 * 成功后**销毁该用户的其他所有会话**（当前会话保留），
 * 避免旧设备在密码已变更的情况下继续可用。
 *
 * @param params 用户 id、当前会话 id、当前密码与新密码
 * @returns 被强制下线的其他会话数量
 * @throws AppError(UNAUTHORIZED) 当前密码错误
 * @throws AppError(NOT_FOUND) 用户不存在
 */
export async function changePassword(params: {
  userId: string;
  sessionId: string;
  currentPassword: string;
  newPassword: string;
}): Promise<number> {
  const ok = await verifyCurrentPassword(params.userId, params.currentPassword);
  if (!ok) throw new AppError(ERROR_CODES.INVALID_PASSWORD, '当前密码错误');

  const hashed = await hashPassword(params.newPassword);
  userRepo.updatePassword(params.userId, hashed);

  return sessionRepo.deleteOthers(params.userId, params.sessionId);
}

/**
 * 生成（或重新生成）恢复码。
 *
 * 返回的明文**只有这一次机会**：库里存的是 scrypt 哈希，之后任何接口都读不出来。
 * 重新生成会覆盖旧码 —— 后者立即失效，避免「多枚同时有效的恢复码」扩大攻击面。
 *
 * @param userId 用户 id
 * @returns 明文恢复码（已按 5 位分组）与生成时间
 */
export async function issueRecoveryCode(
  userId: string,
): Promise<{ code: string; createdAt: number }> {
  const raw = generateRecoveryCode();
  const hashed = await hashPassword(raw);
  userRepo.updateRecoveryCode(userId, hashed);
  return { code: formatRecoveryCode(raw), createdAt: Date.now() };
}

/**
 * 恢复码状态（设置页展示：是否已设置、何时生成）。
 *
 * 只回是/否与时间，**不回**恢复码本身 —— 明文没有任何途径能再取出。
 *
 * @param userId 用户 id
 * @returns 是否已设置与生成时间
 */
export function recoveryCodeStatus(userId: string): { enabled: boolean; createdAt: number | null } {
  const user = userRepo.findById(userId);
  return {
    enabled: Boolean(user?.recoveryHash),
    createdAt: user?.recoveryCreatedAt ?? null,
  };
}

/**
 * 撤销恢复码。
 *
 * 用户主动关闭这条重置路径（例如打印件丢失、担心泄露）。
 *
 * @param userId 用户 id
 */
export function revokeRecoveryCode(userId: string): void {
  userRepo.updateRecoveryCode(userId, null);
}

/**
 * 凭恢复码重置密码（**无鉴权**接口，因此与登录共用一套退避）。
 *
 * 成功后三件事缺一不可：换密码、**作废恢复码**（一次性）、销毁全部会话 ——
 * 少任何一件都意味着「用过一次的凭据继续有效」。
 *
 * @param input 恢复码、新密码与来源 IP（退避键）
 * @throws AppError(INVALID_RECOVERY_CODE) 恢复码不正确，或账户未设置恢复码
 * @throws AppError(TOO_MANY_REQUESTS) 处于退避期
 */
export async function resetPasswordWithRecovery(input: {
  recoveryCode: string;
  newPassword: string;
  ip?: string | null;
}): Promise<void> {
  // 键带前缀：与登录失败互不牵连（密码输错几次不该连累恢复码这条路）
  const throttleKey = `recovery:${input.ip ?? 'local'}`;
  assertNotThrottled(throttleKey);

  const user = userRepo.findByUsername('local');
  const stored = user
    ? {
        hash: user.recoveryHash,
        salt: user.recoverySalt,
        algo: user.recoveryAlgo,
        params: user.recoveryParams,
      }
    : null;

  /*
   * 未设置恢复码时给出**可执行的下一步**（本机重置），而不是含糊的
   * 「恢复码不正确」—— 后者会让人反复核对一个根本不存在的码。
   */
  if (
    !user ||
    !stored ||
    stored.hash === null ||
    stored.salt === null ||
    stored.algo === null ||
    stored.params === null
  ) {
    throw new AppError(
      ERROR_CODES.INVALID_RECOVERY_CODE,
      '当前账户未设置恢复码，请在桌面端使用「本机重置账户」，或执行 pnpm reset-password',
    );
  }

  const matched = await verifyPassword(normalizeRecoveryCode(input.recoveryCode), {
    hash: stored.hash,
    salt: stored.salt,
    algo: stored.algo,
    params: parsePasswordParams(stored.params),
  });

  if (!matched) {
    recordFailure(throttleKey);
    throw new AppError(ERROR_CODES.INVALID_RECOVERY_CODE, '恢复码不正确，请核对后重试');
  }

  clearFailures(throttleKey);

  const hashed = await hashPassword(input.newPassword);
  userRepo.updatePassword(user.id, hashed);
  // 一次性：用过的恢复码立即作废，不让它长期充当「第二把钥匙」
  userRepo.updateRecoveryCode(user.id, null);
  // 密码都换了，旧会话不应继续有效
  sessionRepo.deleteByUserId(user.id);
}

/**
 * 清理过期会话（启动时与登录后顺手调用）。
 *
 * @returns 被清理的会话数量
 */
export function cleanupExpiredSessions(): number {
  return sessionRepo.deleteExpired(Date.now());
}
