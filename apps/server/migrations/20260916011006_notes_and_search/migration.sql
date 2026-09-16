-- ============================================================
-- 笔记模块 + 全局搜索（FTS5）
-- ------------------------------------------------------------
-- 前半段由 drizzle-kit generate 产出；后半段（FTS5 虚表与触发器）
-- 是**手写**的 —— drizzle 无法声明虚拟表，这是本项目的既定做法：
-- 生成的 SQL 允许人工增补，但增补内容必须在注释里说明原因。
-- ============================================================

-- ---------- 笔记文件夹 ----------
CREATE TABLE `note_folders` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	-- 父文件夹；当前只支持一层，保留字段以便扩展
	`parent_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_note_folders_parent_id_note_folders_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `note_folders`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint

-- ---------- 笔记 ----------
CREATE TABLE `notes` (
	`id` text PRIMARY KEY,
	-- 允许空标题：新建后未命名是正常状态
	`title` text DEFAULT '' NOT NULL,
	-- 删除文件夹时置空而不是级联删除笔记：笔记是内容，文件夹只是组织手段
	`folder_id` text,
	`content_md` text DEFAULT '' NOT NULL,
	-- 纯文本摘要，保存时由 packages/core 计算（列表与搜索都用它）
	`excerpt` text,
	-- 字数：中文按字符、英文按单词
	`word_count` integer DEFAULT 0 NOT NULL,
	`is_pinned` integer DEFAULT false NOT NULL,
	`pinned_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_notes_folder_id_note_folders_id_fk` FOREIGN KEY (`folder_id`) REFERENCES `note_folders`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint

-- ---------- 笔记 ↔ 标签 ----------
CREATE TABLE `note_tags` (
	`note_id` text NOT NULL,
	`tag_id` text NOT NULL,
	CONSTRAINT `note_tags_pk` PRIMARY KEY(`note_id`, `tag_id`),
	CONSTRAINT `fk_note_tags_note_id_notes_id_fk` FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_note_tags_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint

-- ---------- 全局搜索索引源表 ----------
-- ⚠️ title / body 存的是**已逐字切分**的文本（个人工作台 → 个 人 工 作 台），
--    不是原始文本。原因见下方 FTS5 段落与 docs/数据库设计.md §3.2。
--    因此展示用的标题与摘要一律回源表取，不要直接渲染这两列。
CREATE TABLE `search_index` (
	`idx_id` integer PRIMARY KEY AUTOINCREMENT,
	-- note | todo | bookmark | file
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint

CREATE INDEX `idx_note_folders_parent` ON `note_folders` (`parent_id`,`sort_order`);
--> statement-breakpoint
CREATE INDEX `idx_note_tags_tag` ON `note_tags` (`tag_id`);
--> statement-breakpoint
CREATE INDEX `idx_notes_folder` ON `notes` (`deleted_at`,`folder_id`);
--> statement-breakpoint
CREATE INDEX `idx_notes_updated` ON `notes` (`deleted_at`,`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_search_index` ON `search_index` (`entity_type`,`entity_id`);
--> statement-breakpoint
CREATE INDEX `idx_search_index_entity` ON `search_index` (`entity_type`,`entity_id`);
--> statement-breakpoint

-- ============================================================
-- 以下为手写部分：FTS5 全文索引
-- ------------------------------------------------------------
-- 分词器选 unicode61 而不是 trigram：已实测 trigram 要求查询词 ≥ 3 字符，
-- 双字中文（「玻璃」「布局」）返回 0 条 —— 中文双字词太常见，不能接受。
-- 中文靠**应用层逐字切分**解决（packages/core/src/search/cjk.ts）。
-- 见 docs/数据库设计.md §3.2。
-- ============================================================

CREATE VIRTUAL TABLE `search_fts` USING fts5(
	title,
	body,
	content = 'search_index',
	content_rowid = 'idx_id',
	tokenize = 'unicode61'
);
--> statement-breakpoint

-- 同步触发器：这三条是 FTS5 外部内容表的标准写法。
-- 外部内容表不存原文（只存索引），因此删除时必须把「旧的原文」再喂一次
-- 让 FTS5 据此反查并清理倒排项 —— 少了这一步，索引里会残留已删除的词条。
CREATE TRIGGER `trg_search_index_ai` AFTER INSERT ON `search_index` BEGIN
	INSERT INTO `search_fts`(rowid, title, body) VALUES (new.idx_id, new.title, new.body);
END;
--> statement-breakpoint

CREATE TRIGGER `trg_search_index_ad` AFTER DELETE ON `search_index` BEGIN
	INSERT INTO `search_fts`(`search_fts`, rowid, title, body) VALUES ('delete', old.idx_id, old.title, old.body);
END;
--> statement-breakpoint

CREATE TRIGGER `trg_search_index_au` AFTER UPDATE ON `search_index` BEGIN
	INSERT INTO `search_fts`(`search_fts`, rowid, title, body) VALUES ('delete', old.idx_id, old.title, old.body);
	-- 注意 UPDATE 后 rowid 可能变化（本项目按 (entity_type, entity_id) upsert，idx_id 稳定），
	-- 这里用 new.idx_id 而非 old，保证与内容表一致
	INSERT INTO `search_fts`(rowid, title, body) VALUES (new.idx_id, new.title, new.body);
END;
