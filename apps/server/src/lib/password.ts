import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
) => Promise<Buffer>;

/**
 * 密码哈希（Node 内置 scrypt）。
 *
 * 为什么不用 bcrypt / argon2：它们是**原生模块**，Electron 打包时必须针对 ABI
 * 重新编译（还要在每个目标平台各编一遍）。scrypt 是 Node 内置能力，
 * 安全性足够，且完全没有这条打包负担。
 *
 * 参数存进数据库（`password_params`），因此将来提升成本参数不会导致
 * 旧密码无法校验 —— 校验时按每个用户自己的参数计算。
 */

/** scrypt 成本参数 */
export interface PasswordParams {
  /** CPU/内存成本（必须是 2 的幂） */
  N: number;
  /** 块大小 */
  r: number;
  /** 并行度 */
  p: number;
  /** 派生密钥长度（字节） */
  keylen: number;
}

/**
 * 默认成本参数。
 *
 * `128 * N * r` = 16 MB，低于 Node 默认的 32 MB maxmem 上限，
 * 因此不需要额外传 `maxmem`；单次计算约几十毫秒，个人登录场景完全可接受。
 */
export const DEFAULT_PASSWORD_PARAMS: PasswordParams = { N: 16384, r: 8, p: 1, keylen: 64 };

/** 哈希结果（与 users 表的字段一一对应） */
export interface PasswordHash {
  /** 派生密钥（hex） */
  hash: string;
  /** 随机盐（hex） */
  salt: string;
  /** 算法标识，便于将来迁移 */
  algo: string;
  /** 本次使用的参数（JSON 存储） */
  params: PasswordParams;
}

/**
 * 计算密码哈希。
 *
 * @param password 明文密码
 * @param params 成本参数，默认 DEFAULT_PASSWORD_PARAMS
 * @returns 哈希、盐、算法与参数
 * @throws 当密码为空时抛出 Error
 */
export async function hashPassword(
  password: string,
  params: PasswordParams = DEFAULT_PASSWORD_PARAMS,
): Promise<PasswordHash> {
  if (!password) throw new Error('密码不能为空');

  const salt = randomBytes(16);
  const derived = await scryptAsync(password, salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
  });

  return {
    hash: derived.toString('hex'),
    salt: salt.toString('hex'),
    algo: 'scrypt',
    params,
  };
}

/**
 * 校验密码。
 *
 * 用 `timingSafeEqual` 做定长比较，避免通过响应时间差推断出正确前缀。
 *
 * @param password 待校验的明文密码
 * @param stored 数据库中存储的哈希、盐、算法与参数
 * @returns 是否匹配；算法未知或长度不等时返回 false（而不是抛错）
 * @throws 当 stored 的 hex 字段格式非法时抛出 Error（属于数据损坏，应当暴露）
 */
export async function verifyPassword(
  password: string,
  stored: Pick<PasswordHash, 'hash' | 'salt' | 'algo' | 'params'>,
): Promise<boolean> {
  if (stored.algo !== 'scrypt') return false;

  const salt = Buffer.from(stored.salt, 'hex');
  const expected = Buffer.from(stored.hash, 'hex');
  if (salt.length === 0 || expected.length === 0) {
    throw new Error('存储的密码哈希格式非法');
  }

  const derived = await scryptAsync(password, salt, expected.length, {
    N: stored.params.N,
    r: stored.params.r,
    p: stored.params.p,
  });

  // 长度不同时 timingSafeEqual 会抛错，因此先显式判断
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

/**
 * 把数据库中存储的参数 JSON 解析为强类型对象。
 *
 * 兼容字段缺失的旧数据：缺失项用默认值补齐，而不是让登录直接失败。
 *
 * @param raw 数据库中的 password_params 字段
 * @returns 补全后的参数
 */
export function parsePasswordParams(raw: string): PasswordParams {
  try {
    const parsed = JSON.parse(raw) as Partial<PasswordParams>;
    return { ...DEFAULT_PASSWORD_PARAMS, ...parsed };
  } catch {
    return DEFAULT_PASSWORD_PARAMS;
  }
}
