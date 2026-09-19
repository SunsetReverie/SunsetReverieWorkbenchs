-- 用户图片头像：users 加 avatar_url 列（存相对 uploads 的路径，如 avatars/<ulid>.png）。
-- null 表示未设置，前端回退到 avatar_text 字符头像。
--
-- 注：drizzle generate 时快照链缺少 20260918000000_* 两个手写迁移的结构，
-- 产物里重复包含了 ai_memories / entity_embeddings / tags.scope 等已应用语句，
-- 已人工移除，只保留本次真正的增量（见 migrations/README.md「生成的 SQL 允许人工增补」）。
ALTER TABLE `users` ADD `avatar_url` text;
