CREATE TABLE `web_page_cache` (
	`id` text PRIMARY KEY,
	`url` text NOT NULL,
	`url_hash` text NOT NULL,
	`session_id` text NOT NULL,
	`title` text NOT NULL,
	`final_url` text NOT NULL,
	`domain` text NOT NULL,
	`content` text NOT NULL,
	`truncated` integer DEFAULT false NOT NULL,
	`fetched_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_web_page_cache_session_id_chat_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_web_page_cache_scope` ON `web_page_cache` (`session_id`,`url_hash`);--> statement-breakpoint
CREATE INDEX `idx_web_page_cache_expiry` ON `web_page_cache` (`expires_at`);