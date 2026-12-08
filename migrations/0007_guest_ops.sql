CREATE TABLE `guest_ops` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`guest_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
