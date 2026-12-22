import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type { Row } from "./Sql.ts";

/**
 * Moves the unsent confirmation e-mails of a site to its new token version. A
 * recovery that keeps the channels runs it after its site update, in the same
 * batch. A message of an older version stays stale. A site without an access
 * e-mail gets no change, because its recovery does not prove the same owner.
 */
export const carryChannelEmails = (
  sql: SqlClient.SqlClient,
  siteId: string,
  now: number,
): Statement.Statement<Row> =>
  sql`UPDATE monitoring_outbox SET updated_at = ${now},
        payload = json_set(payload, '$.ownership_token_version', s.ownership_token_version)
      FROM monitored_sites AS s
      WHERE s.id = ${siteId} AND s.access_email_key IS NOT NULL
        AND monitoring_outbox.monitored_site_id = s.id
        AND monitoring_outbox.kind = 'channel_email' AND monitoring_outbox.sent_at IS NULL
        AND json_extract(monitoring_outbox.payload, '$.ownership_token_version')
          = s.ownership_token_version - 1`;
