CREATE TABLE `schedule_entries` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`date` text NOT NULL,
	`start_time` text,
	`end_time` text,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_schedule_entries_date` ON `schedule_entries` (`date`,`start_time`);