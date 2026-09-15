CREATE TABLE `tags` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`color` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `todo_tags` (
	`todo_id` text NOT NULL,
	`tag_id` text NOT NULL,
	CONSTRAINT `todo_tags_pk` PRIMARY KEY(`todo_id`, `tag_id`),
	CONSTRAINT `fk_todo_tags_todo_id_todos_id_fk` FOREIGN KEY (`todo_id`) REFERENCES `todos`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_todo_tags_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `todos` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`description` text,
	`status` text DEFAULT 'todo' NOT NULL,
	`priority` text DEFAULT 'mid' NOT NULL,
	`due_at` integer,
	`completed_at` integer,
	`parent_id` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_todos_parent_id_todos_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `todos`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_tags_name` ON `tags` (`name`);--> statement-breakpoint
CREATE INDEX `idx_todo_tags_tag` ON `todo_tags` (`tag_id`);--> statement-breakpoint
CREATE INDEX `idx_todos_active` ON `todos` (`deleted_at`,`status`,`sort_order`);--> statement-breakpoint
CREATE INDEX `idx_todos_due` ON `todos` (`due_at`) WHERE due_at IS NOT NULL AND deleted_at IS NULL;--> statement-breakpoint
CREATE INDEX `idx_todos_parent` ON `todos` (`parent_id`);