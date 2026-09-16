CREATE TABLE `pomodoro_sessions` (
	`id` text PRIMARY KEY,
	`todo_id` text,
	`phase` text NOT NULL,
	`planned_seconds` integer NOT NULL,
	`actual_seconds` integer DEFAULT 0 NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`completed` integer DEFAULT false NOT NULL,
	`interrupted` integer DEFAULT false NOT NULL,
	`task_label` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_pomodoro_sessions_todo_id_todos_id_fk` FOREIGN KEY (`todo_id`) REFERENCES `todos`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_pomo_started` ON `pomodoro_sessions` (`started_at`);--> statement-breakpoint
CREATE INDEX `idx_pomo_todo` ON `pomodoro_sessions` (`todo_id`) WHERE todo_id IS NOT NULL;