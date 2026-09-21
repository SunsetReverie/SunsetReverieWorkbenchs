ALTER TABLE `users` ADD `recovery_hash` text;--> statement-breakpoint
ALTER TABLE `users` ADD `recovery_salt` text;--> statement-breakpoint
ALTER TABLE `users` ADD `recovery_algo` text;--> statement-breakpoint
ALTER TABLE `users` ADD `recovery_params` text;--> statement-breakpoint
ALTER TABLE `users` ADD `recovery_created_at` integer;