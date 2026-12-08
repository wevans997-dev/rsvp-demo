CREATE TABLE `planner_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`column` text NOT NULL,
	`position` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `planner_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor_id` text,
	`at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`kind` text NOT NULL,
	`summary` text NOT NULL,
	`confirmation` integer DEFAULT false NOT NULL,
	`undo` text,
	`undone_at` integer
);
--> statement-breakpoint
CREATE TABLE `planner_guard` (
	`ok` integer NOT NULL,
	CONSTRAINT "planner_guard_ok" CHECK("planner_guard"."ok" = 1)
);
--> statement-breakpoint
CREATE TABLE `planner_ops` (
	`operation_id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `planner_people` (
	`id` text PRIMARY KEY NOT NULL,
	`block_id` text NOT NULL,
	`member_order` integer DEFAULT 0 NOT NULL,
	`name` text,
	`phone` text,
	`guest_id` text,
	`note` text DEFAULT '' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`declined_at` integer,
	`decline_reason` text,
	`unexpected_signup` integer DEFAULT false NOT NULL,
	`needs_review` integer DEFAULT false NOT NULL,
	`confirmed_at` integer,
	`confirmed_by` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`block_id`) REFERENCES `planner_blocks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `planner_people_phone_unique` ON `planner_people` (`phone`);--> statement-breakpoint
CREATE UNIQUE INDEX `planner_people_guest_id_unique` ON `planner_people` (`guest_id`);--> statement-breakpoint
CREATE INDEX `planner_people_block_idx` ON `planner_people` (`block_id`);--> statement-breakpoint
CREATE TABLE `planner_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`cap` integer DEFAULT 40 NOT NULL
);
--> statement-breakpoint
INSERT INTO `planner_state` (`id`, `revision`, `cap`) VALUES (1, 1, 40);
