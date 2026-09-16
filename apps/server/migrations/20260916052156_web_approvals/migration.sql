CREATE TABLE `web_approvals` (
	`id` text PRIMARY KEY,
	`url` text NOT NULL,
	`url_hash` text NOT NULL,
	`session_id` text NOT NULL,
	`approved_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_web_approvals_session_id_chat_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_web_approvals_scope` ON `web_approvals` (`session_id`,`url_hash`);--> statement-breakpoint
CREATE INDEX `idx_web_approvals_expiry` ON `web_approvals` (`expires_at`);