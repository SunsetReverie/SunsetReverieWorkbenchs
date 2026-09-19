-- AI 记忆：AI 助手长期记住的用户偏好、项目背景与常用约定。
-- 每次对话开始时全量注入系统提示词（个人规模几十条，体积可忽略），
-- 模型也可通过 save_memory / delete_memory 工具维护（写操作走二次确认）。
CREATE TABLE `ai_memories` (
	`id` text PRIMARY KEY,
	`content` text NOT NULL,
	`category` text DEFAULT 'general' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_ai_memories_updated` ON `ai_memories` (`updated_at`);--> statement-breakpoint
-- 实体向量：笔记/记忆的 embedding，BLOB 存 Float32Array 原始字节。
-- 检索在 JS 侧做暴力余弦相似度（个人规模毫秒级，见 docs/数据库设计.md §8.3），
-- 不引入 sqlite-vec 等原生扩展 —— 与「无原生依赖」原则一致。
-- 主键含 model：换向量模型后旧向量留存，检索按当前模型过滤，重嵌完成前不丢能力。
CREATE TABLE `entity_embeddings` (
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`model` text NOT NULL,
	`dim` integer NOT NULL,
	`vector` blob NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY (`entity_type`, `entity_id`, `model`)
);
