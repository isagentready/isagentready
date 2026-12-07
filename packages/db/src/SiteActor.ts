/**
 * The identity that acts on a monitored site, and its authorization
 * statements. Each site action puts these statements first in its batch, so
 * the check and the write commit together: a token that a recovery replaced,
 * or a session that was revoked, after the read fails the batch.
 */
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";
import { Monitoring } from "./Monitoring.ts";
import { MonitoringAccess, type SessionAuthority } from "./MonitoringAccess.ts";
import type { Row } from "./Sql.ts";
/** A session can authorize a sensitive action for 15 minutes after sign-in. */
export const FRESH_AUTH_LIFETIME_MS = 15 * 60_000;
export const freshSince = (now: number): number => now - FRESH_AUTH_LIFETIME_MS;

/** Who acts on a site. */
export type SiteActor =
  | {
      /** The bearer of the management token of the API. */
      readonly kind: "management_token";
      readonly siteId: string;
      readonly tokenDigest: Uint8Array;
    }
  | {
      /** A browser session of the site, or of the account that owns it. */
      readonly kind: "browser_session";
      readonly sessionId: string;
      readonly authority: SessionAuthority;
    };

/**
 * What an action needs: `owner` (the actor holds the site), `manage` (and a
 * current ownership), `fresh_manage` (and a sign-in in the last 15 minutes
 * for a session). Port of the requirements of `with_locked_owned_site/4`.
 */
export type Requirement = "owner" | "manage" | "fresh_manage";

/** The site of an actor. */
export const actorSiteId = (actor: SiteActor): string =>
  actor.kind === "management_token" ? actor.siteId : actor.authority.siteId;

/** The authorization statements of an actor and a requirement at `now`. */
export const authorizationStatements = (
  actor: SiteActor,
  requirement: Requirement,
  now: number,
): Effect.Effect<ReadonlyArray<Statement<Row>>, never, Monitoring | MonitoringAccess> =>
  Effect.gen(function* () {
    if (actor.kind === "management_token") {
      const monitoring = yield* Monitoring;
      return monitoring.statements.authorizeManagementToken(
        actor.siteId,
        actor.tokenDigest,
        requirement === "owner" ? "any" : "current",
        now,
      );
    }
    const access = yield* MonitoringAccess;
    return access.statements.authorizeOwnedSite(
      {
        sessionId: actor.sessionId,
        authority: actor.authority,
        requirement,
        // Port of `fresh?/2` at the time of the action, not of the sign-in check.
        freshSince: freshSince(now),
      },
      now,
    );
  });
