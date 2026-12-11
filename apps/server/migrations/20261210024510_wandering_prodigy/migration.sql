CREATE TABLE `mood_entries` (
	`id` text PRIMARY KEY,
	`date` text NOT NULL,
	`mood` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_mood_entries_date` ON `mood_entries` (`date`);