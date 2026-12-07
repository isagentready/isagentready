-- D1 schema, version 16: drop the tables of the browser probe.
--
-- The owner decided on 2026-12-03 to drop the browser probe. The TypeScript
-- stack has no browser probe, so no code reads or writes these tables. The
-- conversion from PostgreSQL leaves the source tables out
-- (docs/architecture/d1-data-conversion.md). DROP TABLE also drops the
-- indexes of each table.

DROP TABLE browser_task_runs;
DROP TABLE browser_task_dispositions;
DROP TABLE browser_probe_daily_usage;
