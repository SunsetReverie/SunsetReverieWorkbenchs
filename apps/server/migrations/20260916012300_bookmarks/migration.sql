CREATE TABLE `bookmark_categories` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `bookmark_tags` (
	`bookmark_id` text NOT NULL,
	`tag_id` text NOT NULL,
	CONSTRAINT `bookmark_tags_pk` PRIMARY KEY(`bookmark_id`, `tag_id`),
	CONSTRAINT `fk_bookmark_tags_bookmark_id_bookmarks_id_fk` FOREIGN KEY (`bookmark_id`) REFERENCES `bookmarks`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_bookmark_tags_tag_id_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `bookmarks` (
	`id` text PRIMARY KEY,
	`url` text NOT NULL,
	`url_key` text NOT NULL,
	`domain` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`favicon_url` text,
	`category_id` text,
	`is_starred` integer DEFAULT false NOT NULL,
	`meta_status` text DEFAULT 'none' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_bookmarks_category_id_bookmark_categories_id_fk` FOREIGN KEY (`category_id`) REFERENCES `bookmark_categories`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_bookmark_categories_name` ON `bookmark_categories` (`name`);--> statement-breakpoint
CREATE INDEX `idx_bookmark_tags_tag` ON `bookmark_tags` (`tag_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_bookmarks_url_key` ON `bookmarks` (`url_key`);--> statement-breakpoint
CREATE INDEX `idx_bookmarks_cat` ON `bookmarks` (`deleted_at`,`category_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_bookmarks_star` ON `bookmarks` (`is_starred`,`created_at`) WHERE is_starred = 1 AND deleted_at IS NULL;