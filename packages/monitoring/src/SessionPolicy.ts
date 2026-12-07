/**
 * The lifetimes of access links and browser sessions. Port of the
 * attributes of `Isagentready.Monitoring.Access` and the predicates of
 * `Access.Session` and `Access.Request`.
 */
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import type { NewSession } from "@isagentready/db/MonitoringAccessFlows";
import type { MonitoringBrowserSessionRow, MonitoringPendingSetupRow } from "@isagentready/db/Rows";
import { issueToken } from "./Tokens.ts";

import { freshSince } from "@isagentready/db/SiteActor";
export { freshSince, FRESH_AUTH_LIFETIME_MS } from "@isagentready/db/SiteActor";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** An access link stays valid 30 minutes. Port of `@access_request_lifetime_minutes`. */
export const ACCESS_REQUEST_LIFETIME_MS = 30 * MINUTE_MS;
/** A pending setup stays open 24 hours. Port of `@pending_setup_lifetime_hours`. */
export const PENDING_SETUP_LIFETIME_MS = 24 * HOUR_MS;
/** A proof challenge stays valid 24 hours. Port of `@proof_challenge_lifetime_hours`. */
export const PROOF_CHALLENGE_LIFETIME_MS = 24 * HOUR_MS;
/** A session ends after 7 days without use. Port of `@session_idle_lifetime_days`. */
export const SESSION_IDLE_LIFETIME_MS = 7 * DAY_MS;
/** A session ends 30 days after the sign-in. Port of `@session_absolute_lifetime_days`. */
export const SESSION_ABSOLUTE_LIFETIME_MS = 30 * DAY_MS;
/** A session records its use at most once an hour. Port of `@session_touch_interval_seconds`. */
export const SESSION_TOUCH_INTERVAL_MS = HOUR_MS;
/** The expiry times of a new session at `now`. */
export const sessionLifetimes = (
  now: number,
): { readonly idleExpiresAt: number; readonly expiresAt: number } => ({
  idleExpiresAt: now + SESSION_IDLE_LIFETIME_MS,
  expiresAt: now + SESSION_ABSOLUTE_LIFETIME_MS,
});

type SessionTimes = Pick<
  MonitoringBrowserSessionRow,
  "revoked_at" | "idle_expires_at" | "expires_at" | "authenticated_at" | "last_used_at"
>;

/** True for a session that is not revoked, idle or expired. Port of `Session.active?/2`. */
export const isSessionActive = (session: SessionTimes, now: number): boolean =>
  session.revoked_at === null && session.idle_expires_at > now && session.expires_at > now;

/** True for a sign-in in the last 15 minutes. Port of `Session.fresh?/3`. */
export const isSessionFresh = (session: SessionTimes, now: number): boolean =>
  session.authenticated_at >= freshSince(now) && session.authenticated_at <= now;

/** True when the session should record its use now. Port of the interval of `touch_session/2`. */
export const isTouchDue = (session: SessionTimes, now: number): boolean =>
  now - session.last_used_at >= SESSION_TOUCH_INTERVAL_MS;

/** The idle expiry after a touch: 7 days, never after the absolute expiry. */
export const touchedIdleExpiry = (session: SessionTimes, now: number): number =>
  Math.min(now + SESSION_IDLE_LIFETIME_MS, session.expires_at);

/** True for an open setup. Port of `Session.valid_pending?/2`. */
export const isPendingSetupOpen = (
  setup: Pick<MonitoringPendingSetupRow, "cancelled_at" | "consumed_at" | "state" | "expires_at">,
  now: number,
): boolean =>
  setup.cancelled_at === null &&
  setup.consumed_at === null &&
  (setup.state === "awaiting_email" ||
    setup.state === "email_confirmed" ||
    setup.state === "proof_pending") &&
  setup.expires_at > now;

/**
 * A new browser session: a 256-bit session token, its digest, and the idle
 * and absolute expiry from now. The caller puts `rawToken` in a cookie and
 * keeps nothing else of it.
 */
export const newBrowserSession: Effect.Effect<
  { readonly session: NewSession; readonly rawToken: string },
  never,
  SecureRandom.SecureRandom
> = Effect.gen(function* () {
  const token = yield* issueToken("session");
  const now = yield* Clock.currentTimeMillis;
  const lifetimes = sessionLifetimes(now);
  return {
    rawToken: token.raw,
    session: {
      id: yield* (yield* SecureRandom.SecureRandom).uuidV4(),
      tokenDigest: token.digest,
      idleExpiresAt: lifetimes.idleExpiresAt,
      expiresAt: lifetimes.expiresAt,
    },
  };
});
