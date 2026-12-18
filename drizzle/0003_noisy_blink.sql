CREATE TABLE `ai_cache` (
	`key` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`response_json` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ai_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`day` text NOT NULL,
	`owner_id` text,
	`purpose` text NOT NULL,
	`model` text NOT NULL,
	`prompt_tokens` integer,
	`output_tokens` integer,
	`latency_ms` integer,
	`outcome` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "ai_call_purpose_valid" CHECK("ai_calls"."purpose" in ('coach','explain','goal')),
	CONSTRAINT "ai_call_outcome_valid" CHECK("ai_calls"."outcome" in ('reserved','ok','rejected','timeout','provider_error','blocked','truncated','malformed'))
);
--> statement-breakpoint
CREATE INDEX `ai_calls_day` ON `ai_calls` (`day`);