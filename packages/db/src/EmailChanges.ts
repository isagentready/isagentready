import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import type { Row } from "./Sql.ts";

const endOpenChanges = (
  sql: SqlClient.SqlClient,
  sites: Statement.Fragment,
  now: number,
): Statement.Statement<Row> =>
  sql`UPDATE monitoring_access_requests SET revoked_at = ${now}, updated_at = ${now}
      WHERE purpose = 'change_email' AND consumed_at IS NULL AND revoked_at IS NULL
        AND monitored_site_id IN (${sites})`;

/** Ends the open changes of the access e-mail of a site. */
export const endSiteEmailChanges = (
  sql: SqlClient.SqlClient,
  siteId: string,
  now: number,
): Statement.Statement<Row> => endOpenChanges(sql, sql`${siteId}`, now);

/**
 * Ends the open changes of the access e-mail of each site that a session
 * manages: its own site, or the sites of its account. This includes an expired
 * session, but not a revoked one. A request does not store its session. Run it
 * before the revocation of the session, in the same batch.
 */
export const endSessionEmailChanges = (
  sql: SqlClient.SqlClient,
  sessionId: string,
  now: number,
): Statement.Statement<Row> =>
  endOpenChanges(
    sql,
    sql`SELECT monitored_site_id FROM monitoring_browser_sessions
          WHERE id = ${sessionId} AND revoked_at IS NULL AND monitored_site_id IS NOT NULL
        UNION SELECT m.monitored_site_id FROM monitoring_memberships AS m
          JOIN monitoring_browser_sessions AS s ON s.account_id = m.account_id
          WHERE s.id = ${sessionId} AND s.revoked_at IS NULL`,
    now,
  );
