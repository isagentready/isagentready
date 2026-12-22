-- D1 schema, version 19: the time of the last counted proof failure of a site.
--
-- The owner of a site can ask for many proof checks in a short time. A failed
-- proof counts only 5 minutes after the last counted failure.
-- `ownership_checked_at` cannot hold this time, because each check without a
-- decision moves it. `NULL` means no counted failure since the last proof. An
-- existing site starts with `NULL`, so its next failure counts at once.

ALTER TABLE monitored_sites ADD COLUMN ownership_failed_at INTEGER;
