-- D1 schema, version 21: attempt count and failure record of a report request.
--
-- A report render can run out of gate slots, fail every print try, or find no
-- scan document. These additive columns record the attempt number, the failure
-- time, and the fixed failure reason without changing the `status` constraint
-- or existing rows. A new request for the same scan advances `attempt` and
-- clears `failed_at` and `failure_reason`.

ALTER TABLE report_requests ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1);
ALTER TABLE report_requests ADD COLUMN failed_at INTEGER;
ALTER TABLE report_requests ADD COLUMN failure_reason TEXT
  CHECK (failure_reason IS NULL OR failure_reason IN ('no_slot', 'render_failed', 'no_report', 'workflow_failed'));
