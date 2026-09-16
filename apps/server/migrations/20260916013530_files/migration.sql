CREATE TABLE `file_folders` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`parent_id` text,
	`is_starred` integer DEFAULT false NOT NULL,
	`auto_rule` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_file_folders_parent_id_file_folders_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `file_folders`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY,
	`folder_id` text,
	`name` text NOT NULL,
	`ext` text,
	`mime` text,
	`size` integer DEFAULT 0 NOT NULL,
	`storage_path` text NOT NULL,
	`checksum` text,
	`width` integer,
	`height` integer,
	`is_starred` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_files_folder_id_file_folders_id_fk` FOREIGN KEY (`folder_id`) REFERENCES `file_folders`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_file_folders_parent` ON `file_folders` (`parent_id`,`sort_order`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_files_checksum` ON `files` (`checksum`);--> statement-breakpoint
CREATE INDEX `idx_files_folder` ON `files` (`deleted_at`,`folder_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_files_ext` ON `files` (`deleted_at`,`ext`);