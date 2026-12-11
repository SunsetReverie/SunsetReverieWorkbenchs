CREATE TABLE `password_entries` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`username` text DEFAULT '' NOT NULL,
	`password` text NOT NULL,
	`category` text DEFAULT 'other' NOT NULL,
	`website` text DEFAULT '' NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_password_entries_updated` ON `password_entries` (`updated_at`);