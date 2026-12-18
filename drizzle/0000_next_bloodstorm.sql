CREATE TABLE `actual_intervals` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`session_id` text NOT NULL,
	`interval_id` text NOT NULL,
	`round` integer NOT NULL,
	`payload_json` text NOT NULL,
	`occurred_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`session_id`) REFERENCES `sessions`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "actual_interval_round_positive" CHECK("actual_intervals"."round" > 0)
);
--> statement-breakpoint
CREATE TABLE `actual_sets` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`session_id` text NOT NULL,
	`exercise_id` text NOT NULL,
	`set_number` integer NOT NULL,
	`payload_json` text NOT NULL,
	`occurred_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`session_id`) REFERENCES `sessions`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "actual_set_number_positive" CHECK("actual_sets"."set_number" > 0)
);
--> statement-breakpoint
CREATE TABLE `coach_proposals` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`plan_version_id` text NOT NULL,
	`expected_version` integer NOT NULL,
	`status` text NOT NULL,
	`before_json` text NOT NULL,
	`after_json` text NOT NULL,
	`rationale` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`decided_at` text,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `coach_responses` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`prompt` text NOT NULL,
	`response` text NOT NULL,
	`citations_json` text NOT NULL,
	`context_json` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `import_previews` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`archive_json` text NOT NULL,
	`duplicate_external_ids_json` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `mutations` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`request_hash` text NOT NULL,
	`response_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE TABLE `plan_versions` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`plan_id` text NOT NULL,
	`version` integer NOT NULL,
	`name` text NOT NULL,
	`prescription_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "plan_version_positive" CHECK("plan_versions"."version" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_version_owner` ON `plan_versions` (`owner_id`,`plan_id`,`version`);--> statement-breakpoint
CREATE TABLE `profile_facts` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`field` text NOT NULL,
	`value_json` text NOT NULL,
	`original_value_json` text NOT NULL,
	`normalized_value_json` text NOT NULL,
	`original_unit` text,
	`normalized_unit` text,
	`occurred_at` text NOT NULL,
	`timezone` text NOT NULL,
	`provenance_json` text NOT NULL,
	`source_kind` text NOT NULL,
	`external_id` text,
	`verification` text NOT NULL,
	`supersedes_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profile_external_owner` ON `profile_facts` (`owner_id`,`source_kind`,`external_id`);--> statement-breakpoint
CREATE TABLE `session_revisions` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`session_id` text NOT NULL,
	`version` integer NOT NULL,
	`reason` text,
	`prescription_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`session_id`) REFERENCES `sessions`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_revision_owner` ON `session_revisions` (`owner_id`,`session_id`,`version`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	`plan_version_id` text,
	`scheduled_at` text,
	`started_at` text,
	`completed_at` text,
	`timezone` text NOT NULL,
	`provenance_json` text NOT NULL,
	`source_kind` text NOT NULL,
	`external_id` text,
	`original_prescription_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`plan_version_id`) REFERENCES `plan_versions`(`owner_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "session_version_positive" CHECK("sessions"."version" > 0),
	CONSTRAINT "session_status_valid" CHECK("sessions"."status" in ('planned','in_progress','completed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_external_owner` ON `sessions` (`owner_id`,`source_kind`,`external_id`);--> statement-breakpoint
CREATE TABLE `symptom_events` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`symptom_id` text NOT NULL,
	`kind` text NOT NULL,
	`severity` integer,
	`notes` text,
	`occurred_at` text NOT NULL,
	`timezone` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`symptom_id`) REFERENCES `symptoms`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "symptom_event_kind_valid" CHECK("symptom_events"."kind" in ('opened','updated','resolved','reopened')),
	CONSTRAINT "symptom_event_severity_valid" CHECK("symptom_events"."severity" is null or "symptom_events"."severity" between 0 and 10)
);
--> statement-breakpoint
CREATE TABLE `symptoms` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`status` text NOT NULL,
	`opened_at` text NOT NULL,
	`resolved_at` text,
	`provenance_json` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "symptom_status_valid" CHECK("symptoms"."status" in ('open','resolved'))
);
--> statement-breakpoint
CREATE TABLE `version_claims` (
	`owner_id` text NOT NULL,
	`entity` text NOT NULL,
	`id` text NOT NULL,
	`expected_version` integer NOT NULL,
	PRIMARY KEY(`owner_id`, `entity`, `id`, `expected_version`)
);
