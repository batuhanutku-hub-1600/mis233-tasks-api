DROP TABLE `sessions`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_tasks` (
        `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
        `user_id` integer NOT NULL,
        `title` text NOT NULL,
        `status` text DEFAULT 'todo' NOT NULL,
        `priority` text DEFAULT 'medium' NOT NULL,
        `created_at` integer,
        `updated_at` integer,
        `deleted_at` integer,
        FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_tasks`("id", "user_id", "title", "status", "priority", "created_at", "updated_at", "deleted_at") SELECT "id", "user_id", "title", "status", "priority", "created_at", NULL, "deleted_at" FROM `tasks`;--> statement-breakpoint
DROP TABLE `tasks`;--> statement-breakpoint
ALTER TABLE `__new_tasks` RENAME TO `tasks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_tasks_user_status` ON `tasks` (`user_id`,`status`);--> statement-breakpoint
ALTER TABLE `users` ADD `role` text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `created_at`;
