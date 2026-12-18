PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_coach_proposals` (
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
	PRIMARY KEY(`owner_id`, `id`),
	FOREIGN KEY (`owner_id`,`plan_version_id`) REFERENCES `plan_versions`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "proposal_version_positive" CHECK("__new_coach_proposals"."expected_version" > 0),
	CONSTRAINT "proposal_status_valid" CHECK("__new_coach_proposals"."status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
INSERT INTO `__new_coach_proposals`("owner_id", "id", "plan_version_id", "expected_version", "status", "before_json", "after_json", "rationale", "created_at", "decided_at") SELECT "owner_id", "id", "plan_version_id", "expected_version", "status", "before_json", "after_json", "rationale", "created_at", "decided_at" FROM `coach_proposals`;--> statement-breakpoint
DROP TABLE `coach_proposals`;--> statement-breakpoint
ALTER TABLE `__new_coach_proposals` RENAME TO `coach_proposals`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_import_previews` (
	`owner_id` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`archive_json` text NOT NULL,
	`duplicate_external_ids_json` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "import_preview_kind_valid" CHECK("__new_import_previews"."kind" in ('import','restore'))
);
--> statement-breakpoint
INSERT INTO `__new_import_previews`("owner_id", "id", "kind", "archive_json", "duplicate_external_ids_json", "expires_at", "created_at") SELECT "owner_id", "id", "kind", "archive_json", "duplicate_external_ids_json", "expires_at", "created_at" FROM `import_previews`;--> statement-breakpoint
DROP TABLE `import_previews`;--> statement-breakpoint
ALTER TABLE `__new_import_previews` RENAME TO `import_previews`;--> statement-breakpoint
CREATE TABLE `__new_profile_facts` (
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
	PRIMARY KEY(`owner_id`, `id`),
	CONSTRAINT "profile_source_valid" CHECK("__new_profile_facts"."source_kind" in ('user','import','ai')),
	CONSTRAINT "profile_verification_valid" CHECK("__new_profile_facts"."verification" in ('unverified','user_confirmed','ai_inferred'))
);
--> statement-breakpoint
INSERT INTO `__new_profile_facts`("owner_id", "id", "field", "value_json", "original_value_json", "normalized_value_json", "original_unit", "normalized_unit", "occurred_at", "timezone", "provenance_json", "source_kind", "external_id", "verification", "supersedes_id", "created_at") SELECT "owner_id", "id", "field", "value_json", "original_value_json", "normalized_value_json", "original_unit", "normalized_unit", "occurred_at", "timezone", "provenance_json", "source_kind", "external_id", "verification", "supersedes_id", "created_at" FROM `profile_facts`;--> statement-breakpoint
DROP TABLE `profile_facts`;--> statement-breakpoint
ALTER TABLE `__new_profile_facts` RENAME TO `profile_facts`;--> statement-breakpoint
CREATE UNIQUE INDEX `profile_external_owner` ON `profile_facts` (`owner_id`,`source_kind`,`external_id`);