-- D1 schema, version 6: the key identifier of each e-mail digest.
--
-- An e-mail digest is HMAC-SHA256 over the canonical e-mail key. The new
-- column names the key that made it, so a key can rotate without a rewrite
-- of every row: the first key signs, every key of the list verifies. A
-- digest without a key identifier matches nothing. See d1-data-model.md,
-- "Deliberate differences from Elixir".

ALTER TABLE monitored_sites ADD COLUMN access_email_digest_key_id TEXT;
ALTER TABLE monitoring_accounts ADD COLUMN email_digest_key_id TEXT;
ALTER TABLE monitoring_pending_setups ADD COLUMN email_digest_key_id TEXT;
ALTER TABLE monitoring_access_requests ADD COLUMN email_digest_key_id TEXT;
ALTER TABLE monitoring_browser_sessions ADD COLUMN email_digest_key_id TEXT;

-- A new or changed digest needs its key identifier. ALTER TABLE cannot add
-- a CHECK, so triggers do it.
CREATE TRIGGER monitored_sites_digest_key_insert BEFORE INSERT ON monitored_sites
  WHEN NEW.access_email_digest IS NOT NULL AND NEW.access_email_digest_key_id IS NULL
  BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitored_sites_digest_key_update
  BEFORE UPDATE OF access_email_digest, access_email_digest_key_id ON monitored_sites
  WHEN NEW.access_email_digest IS NOT NULL AND NEW.access_email_digest_key_id IS NULL
  BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_accounts_digest_key_insert BEFORE INSERT ON monitoring_accounts
  WHEN NEW.email_digest_key_id IS NULL BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_accounts_digest_key_update
  BEFORE UPDATE OF email_digest, email_digest_key_id ON monitoring_accounts
  WHEN NEW.email_digest_key_id IS NULL BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_pending_setups_digest_key_insert BEFORE INSERT ON monitoring_pending_setups
  WHEN NEW.email_digest_key_id IS NULL BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_access_requests_digest_key_insert BEFORE INSERT ON monitoring_access_requests
  WHEN NEW.email_digest_key_id IS NULL BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
CREATE TRIGGER monitoring_browser_sessions_digest_key_insert BEFORE INSERT ON monitoring_browser_sessions
  WHEN NEW.email_digest_key_id IS NULL BEGIN SELECT RAISE(ABORT, 'digest_key_id_required'); END;
