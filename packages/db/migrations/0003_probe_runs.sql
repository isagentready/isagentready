-- D1 schema, version 3: the phase 0 proof table.
--
-- The probe workflow of apps/api stores one row per run. A later migration
-- drops this table when real endpoints replace the proof endpoints.

CREATE TABLE probe_runs (
  id TEXT PRIMARY KEY NOT NULL,
  target_url TEXT NOT NULL,
  status INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
