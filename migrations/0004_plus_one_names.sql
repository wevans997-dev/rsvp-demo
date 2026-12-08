ALTER TABLE `guests` ADD `plus_one_first_name` text;--> statement-breakpoint
ALTER TABLE `guests` ADD `plus_one_last_name` text;--> statement-breakpoint
-- Carry existing single-field names over: first word, then the rest.
UPDATE `guests` SET
  `plus_one_first_name` = CASE
    WHEN instr(trim(`plus_one_name`), ' ') > 0
      THEN substr(trim(`plus_one_name`), 1, instr(trim(`plus_one_name`), ' ') - 1)
    ELSE trim(`plus_one_name`) END,
  `plus_one_last_name` = CASE
    WHEN instr(trim(`plus_one_name`), ' ') > 0
      THEN trim(substr(trim(`plus_one_name`), instr(trim(`plus_one_name`), ' ') + 1))
    ELSE NULL END
WHERE `plus_one_name` IS NOT NULL AND trim(`plus_one_name`) <> '';
