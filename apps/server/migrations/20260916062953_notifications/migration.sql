CREATE TABLE `notifications` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`is_read` integer DEFAULT false NOT NULL,
	`related_type` text,
	`related_id` text,
	`created_at` integer NOT NULL,
	`read_at` integer
);
--> statement-breakpoint
CREATE INDEX `idx_notifications_unread` ON `notifications` (`is_read`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_notifications_time` ON `notifications` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_notifications_rel` ON `notifications` (`type`,`related_id`,`created_at`);