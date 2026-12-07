-- D1 schema, version 11: single-use access links of the site audits.
--
-- A private access link carries a token in its URL. The first request
-- exchanges the token for a browser cookie, and the token cannot be used a
-- second time. A row holds the SHA-256 of each exchanged token, so the token
-- itself is never stored. The rows of an order go with the order.

CREATE TABLE site_audit_access_links (
  token_sha256 TEXT PRIMARY KEY NOT NULL CHECK (length(token_sha256) = 64),
  order_id TEXT NOT NULL REFERENCES site_audit_orders (id) ON DELETE CASCADE,
  redeemed_at INTEGER NOT NULL
) STRICT;

CREATE INDEX site_audit_access_links_order_id ON site_audit_access_links (order_id);
