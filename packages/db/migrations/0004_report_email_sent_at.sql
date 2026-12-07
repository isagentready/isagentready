-- D1 schema, version 4: the send record of the report e-mail.
--
-- Oban unique jobs stopped a second report e-mail in Elixir. A workflow step
-- can run again after a crash, so the step claims the send first:
--   UPDATE report_requests SET email_sent_at = ? WHERE id = ? AND email_sent_at IS NULL
-- Only the step that changed the row sends the e-mail. A crash after the claim
-- loses the e-mail, but never sends it twice.

ALTER TABLE report_requests ADD COLUMN email_sent_at INTEGER;
