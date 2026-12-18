DROP INDEX `profile_external_owner`;--> statement-breakpoint
ALTER TABLE `profile_facts` ADD `source_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `profile_facts` SET `source_name` = coalesce(json_extract(`provenance_json`, '$.sourceName'), '');--> statement-breakpoint
CREATE UNIQUE INDEX `profile_external_owner` ON `profile_facts` (`owner_id`,`source_kind`,`source_name`,`external_id`);--> statement-breakpoint
DROP INDEX `session_external_owner`;--> statement-breakpoint
ALTER TABLE `sessions` ADD `source_name` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `sessions` SET `source_name` = coalesce(json_extract(`provenance_json`, '$.sourceName'), '');--> statement-breakpoint
CREATE UNIQUE INDEX `session_external_owner` ON `sessions` (`owner_id`,`source_kind`,`source_name`,`external_id`);--> statement-breakpoint
ALTER TABLE `actual_intervals` ADD `supersedes_id` text;--> statement-breakpoint
UPDATE `actual_intervals` SET `supersedes_id` = json_extract(`payload_json`, '$.supersedesId');--> statement-breakpoint
CREATE UNIQUE INDEX `actual_interval_base_slot` ON `actual_intervals` (`owner_id`,`session_id`,`interval_id`,`round`) WHERE "actual_intervals"."supersedes_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `actual_interval_correction_target` ON `actual_intervals` (`owner_id`,`supersedes_id`) WHERE "actual_intervals"."supersedes_id" is not null;--> statement-breakpoint
ALTER TABLE `actual_sets` ADD `supersedes_id` text;--> statement-breakpoint
UPDATE `actual_sets` SET `supersedes_id` = json_extract(`payload_json`, '$.supersedesId');--> statement-breakpoint
CREATE UNIQUE INDEX `actual_set_base_slot` ON `actual_sets` (`owner_id`,`session_id`,`exercise_id`,`set_number`) WHERE "actual_sets"."supersedes_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX `actual_set_correction_target` ON `actual_sets` (`owner_id`,`supersedes_id`) WHERE "actual_sets"."supersedes_id" is not null;
