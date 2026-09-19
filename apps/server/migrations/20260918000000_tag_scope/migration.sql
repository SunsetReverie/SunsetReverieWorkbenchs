-- 标签按模块隔离：tags 加 scope 列，唯一约束从 (name) 改为 (scope, name)。
--
-- 存量数据处理（旧库是三模块共用一张全局表，无法自动判断归属）：
-- 按**实际关联**复制成各模块副本 —— todo 侧保留原行，note / bookmark 侧
-- 建副本（id 加前缀避免冲突）并把关联表指向副本。两边都不丢标签。
-- 从未被我方模块关联过的标签（孤儿）不再留在 todo 字典里。

ALTER TABLE `tags` ADD `scope` text NOT NULL DEFAULT 'todo';--> statement-breakpoint
DROP INDEX IF EXISTS `uq_tags_name`;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tags_scope_name` ON `tags` (`scope`,`name`);--> statement-breakpoint

-- note 侧副本（先插副本，再改关联 —— 外键约束要求新引用已存在）
INSERT INTO `tags` (`id`, `name`, `color`, `created_at`, `scope`)
SELECT 'n_' || `id`, `name`, `color`, `created_at`, 'note' FROM `tags`
WHERE `id` IN (SELECT DISTINCT `tag_id` FROM `note_tags`);--> statement-breakpoint
UPDATE `note_tags` SET `tag_id` = 'n_' || `tag_id`;--> statement-breakpoint

-- bookmark 侧副本
INSERT INTO `tags` (`id`, `name`, `color`, `created_at`, `scope`)
SELECT 'b_' || `id`, `name`, `color`, `created_at`, 'bookmark' FROM `tags`
WHERE `id` IN (SELECT DISTINCT `tag_id` FROM `bookmark_tags`);--> statement-breakpoint
UPDATE `bookmark_tags` SET `tag_id` = 'b_' || `tag_id`;--> statement-breakpoint

-- 清理 todo 侧孤儿：只被笔记/收藏用过的标签不再出现在待办字典里
DELETE FROM `tags` WHERE `scope` = 'todo' AND `id` NOT IN (SELECT DISTINCT `tag_id` FROM `todo_tags`);
