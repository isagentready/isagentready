-- D1 schema, version 9: the outbox of the monitoring domain.
--
-- Elixir inserts an Oban job in the transaction that needs it. A Worker can
-- send a queue message only after its batch. When that send fails, the batch
-- has committed a state that nothing completes: an e-mail channel that never
-- gets its confirmation e-mail, or a scan that no workflow runs.
--
-- The batch that makes such a state writes one row here. The sender claims
-- the row, sends, and marks it sent. A Cron Trigger sends each row again that
-- is still unsent after 10 minutes. The row id makes the send idempotent: the
-- e-mail provider gets it as the idempotency key, and the scan workflow uses
-- the scan id as its instance id.

CREATE TABLE monitoring_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  monitored_site_id TEXT NOT NULL REFERENCES monitored_sites (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('channel_email', 'scan_start')),
  payload TEXT NOT NULL CHECK (json_valid(payload) AND length(payload) BETWEEN 2 AND 1024),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claimed_at INTEGER,
  sent_at INTEGER,
  inserted_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

CREATE INDEX monitoring_outbox_unsent_index ON monitoring_outbox (inserted_at, id) WHERE sent_at IS NULL;
CREATE INDEX monitoring_outbox_monitored_site_id_index ON monitoring_outbox (monitored_site_id);
