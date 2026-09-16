CREATE TABLE `chat_messages` (
	`id` text PRIMARY KEY,
	`session_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`reasoning` text,
	`status` text DEFAULT 'ok' NOT NULL,
	`tool_calls` text,
	`tool_call_id` text,
	`prompt_tokens` integer,
	`completion_tokens` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_chat_messages_session_id_chat_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `chat_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `chat_sessions` (
	`id` text PRIMARY KEY,
	`title` text DEFAULT '新对话' NOT NULL,
	`provider` text,
	`model` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `tool_invocations` (
	`id` text PRIMARY KEY,
	`message_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`arguments` text NOT NULL,
	`status` text NOT NULL,
	`result` text,
	`undo_payload` text,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	CONSTRAINT `fk_tool_invocations_message_id_chat_messages_id_fk` FOREIGN KEY (`message_id`) REFERENCES `chat_messages`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `idx_chat_messages_session` ON `chat_messages` (`session_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_chat_sessions_updated` ON `chat_sessions` (`deleted_at`,`updated_at`);--> statement-breakpoint
CREATE INDEX `idx_tool_invocations_status` ON `tool_invocations` (`status`,`created_at`);