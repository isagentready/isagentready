-- D1 schema, version 7: drop the phase 0 proof table.
--
-- The scan pipeline replaces the probe workflow and its endpoints. No code
-- reads or writes `probe_runs` any more.

DROP TABLE probe_runs;
