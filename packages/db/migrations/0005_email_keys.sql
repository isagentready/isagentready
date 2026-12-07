-- D1 schema, version 5: a canonical key for each e-mail address.
--
-- An address column keeps the form that a person entered, for delivery and
-- display. The new key column holds the canonical key of
-- `lib/email-address` (NFC, lower case, the IDNA ASCII form of the domain).
-- Every lookup, uniqueness rule, comparison and join uses the key. SQL cannot
-- compute the key, so the writers give it, and the triggers refuse an empty
-- key. See d1-data-model.md, "Deliberate differences from Elixir".
--
-- Existing rows get their stored value as the key: the writers before this
-- migration stored the lower-case form, and on the production copy every
-- address equals its key (measured, 2026-12-02).

ALTER TABLE leads ADD COLUMN email_key TEXT NOT NULL DEFAULT '';
UPDATE leads SET email_key = email;
DROP INDEX leads_email_index;
CREATE UNIQUE INDEX leads_email_key_index ON leads (email_key);

ALTER TABLE monitoring_accounts ADD COLUMN email_key TEXT NOT NULL DEFAULT '';
UPDATE monitoring_accounts SET email_key = email;
DROP INDEX monitoring_accounts_email_index;
CREATE UNIQUE INDEX monitoring_accounts_email_key_index ON monitoring_accounts (email_key);

ALTER TABLE monitored_sites ADD COLUMN access_email_key TEXT;
UPDATE monitored_sites SET access_email_key = access_email;

ALTER TABLE monitoring_pending_setups ADD COLUMN email_key TEXT NOT NULL DEFAULT '';
UPDATE monitoring_pending_setups SET email_key = email;

ALTER TABLE monitoring_access_requests ADD COLUMN email_key TEXT NOT NULL DEFAULT '';
UPDATE monitoring_access_requests SET email_key = email;

-- A webhook target is its own key (the URL, trimmed).
ALTER TABLE monitoring_channels ADD COLUMN target_key TEXT NOT NULL DEFAULT '';
UPDATE monitoring_channels SET target_key = target;
DROP INDEX monitoring_channels_monitored_site_id_kind_target_index;
CREATE UNIQUE INDEX monitoring_channels_monitored_site_id_kind_target_key_index
  ON monitoring_channels (monitored_site_id, kind, target_key);

-- A row needs a key. ALTER TABLE cannot add a CHECK, so triggers do it.
CREATE TRIGGER leads_email_key_insert BEFORE INSERT ON leads
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER leads_email_key_update BEFORE UPDATE OF email_key ON leads
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_accounts_email_key_insert BEFORE INSERT ON monitoring_accounts
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_accounts_email_key_update BEFORE UPDATE OF email_key ON monitoring_accounts
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_pending_setups_email_key_insert BEFORE INSERT ON monitoring_pending_setups
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_access_requests_email_key_insert BEFORE INSERT ON monitoring_access_requests
  WHEN NEW.email_key = '' BEGIN SELECT RAISE(ABORT, 'email_key_required'); END;
CREATE TRIGGER monitoring_channels_target_key_insert BEFORE INSERT ON monitoring_channels
  WHEN NEW.target_key = '' BEGIN SELECT RAISE(ABORT, 'target_key_required'); END;
CREATE TRIGGER monitoring_channels_target_key_update BEFORE UPDATE OF target_key ON monitoring_channels
  WHEN NEW.target_key = '' BEGIN SELECT RAISE(ABORT, 'target_key_required'); END;
-- The access e-mail and its key come together.
CREATE TRIGGER monitored_sites_access_email_key_insert BEFORE INSERT ON monitored_sites
  WHEN (NEW.access_email IS NULL) <> (NEW.access_email_key IS NULL) OR NEW.access_email_key = ''
  BEGIN SELECT RAISE(ABORT, 'access_email_key_required'); END;
CREATE TRIGGER monitored_sites_access_email_key_update
  BEFORE UPDATE OF access_email, access_email_key ON monitored_sites
  WHEN (NEW.access_email IS NULL) <> (NEW.access_email_key IS NULL) OR NEW.access_email_key = ''
  BEGIN SELECT RAISE(ABORT, 'access_email_key_required'); END;
