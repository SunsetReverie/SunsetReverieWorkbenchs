-- ============================================================
-- 0001_init · 账户、会话、设置
-- ------------------------------------------------------------
-- 约定（见 docs/数据库设计.md §1）：
--   主键   TEXT + ULID（按时间有序，便于导出/导入/跨设备合并）
--   时间   INTEGER（Unix 毫秒，UTC）
--   布尔   INTEGER 0/1
--   软删除 deleted_at INTEGER NULL
--   枚举   TEXT（可读性优先）
-- ============================================================

-- ---------- 用户（单用户模式，保留表结构以便未来扩展）----------
CREATE TABLE users (
  id              TEXT PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  password_salt   TEXT NOT NULL,
  password_algo   TEXT NOT NULL DEFAULT 'scrypt',
  -- JSON：{ N, r, p, keylen }，便于将来提升哈希成本参数而不破坏旧密码校验
  password_params TEXT NOT NULL,
  display_name    TEXT,
  avatar_text     TEXT,
  last_login_at   INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

-- ---------- 登录会话 ----------
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- 只存 token 的 sha256：即使数据库文件泄露，也无法伪造会话
  token_hash   TEXT NOT NULL UNIQUE,
  expires_at   INTEGER NOT NULL,
  remember_me  INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT,
  ip           TEXT,
  created_at   INTEGER NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);

-- ---------- 设置（通用 KV，值一律 JSON）----------
-- 键名形如 appearance.theme / notify.todoDue，默认值由 packages/shared 的
-- SettingsSchema 提供；GET /settings 返回合并默认值后的完整对象。
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
