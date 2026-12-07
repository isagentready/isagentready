/**
 * Bearer authorization of the private monitoring routes. Port of
 * `IsagentreadyWeb.Plugs.MonitoringAuth` with `Monitoring.Auth.authorize/2`,
 * `authorize_current/3` and `Outcomes.authorize_verified_site/1`.
 *
 * Each failure is the same `404` problem: a caller cannot tell a wrong
 * token from an unknown site. The token is compared as a SHA-256 digest in
 * constant time, also when the site does not exist.
 */
import type { QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import type { MonitoredSiteRow } from "@isagentready/db/Rows";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Str from "effect/String";

/**
 * The three pipelines of the router:
 * - `current` (`:monitoring_auth`): the ownership proof must be current.
 * - `token` (`:monitoring_token_auth`): only the token, for the verify call.
 * - `verified` (`:outcome_auth`): a verified site with a current proof.
 */
type MonitoringAuthMode = "current" | "token" | "verified";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** The digest of `Monitoring.Auth` for an unknown site: the comparison still runs. */
const DUMMY_TOKEN = "invalid-monitoring-token";

const sha256 = (text: string): Effect.Effect<Uint8Array> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((digest) => new Uint8Array(digest)),
  );

/** `Plug.Crypto.secure_compare/2`: the time does not depend on the first differing byte. */
const secureCompare = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return difference === 0;
};

/** The token of `Authorization: Bearer <token>`, or an empty string. */
export const bearerToken = (authorization: string | undefined): string =>
  authorization !== undefined && Str.startsWith("Bearer ")(authorization)
    ? Str.slice("Bearer ".length)(authorization)
    : "";

/**
 * The ownership rule of each mode: `Monitoring.Auth.current_ownership?/2`
 * and `Outcomes.authorize_verified_site/1`.
 */
const ownershipRules: Readonly<
  Record<MonitoringAuthMode, (site: MonitoredSiteRow, now: number) => boolean>
> = {
  token: () => true,
  current: (site, now) =>
    (site.status === "verified" || site.status === "paused") &&
    site.ownership_expires_at !== null &&
    site.ownership_expires_at > now,
  verified: (site, now) =>
    site.status === "verified" &&
    site.ownership_expires_at !== null &&
    site.ownership_expires_at > now,
};

/** The site of an id in the canonical UUID form, or `None`. */
const findSite = (
  siteId: string,
): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError, Monitoring> =>
  UUID.test(siteId)
    ? Effect.flatMap(Effect.service(Monitoring), (monitoring) =>
        monitoring.getSite(Str.toLowerCase(siteId)),
      )
    : Effect.succeedNone;

/**
 * The site that the token manages, or `None`. The caller answers `None`
 * with `404`.
 */
export const authorizeMonitoringSite = (
  siteId: string,
  token: string,
  mode: MonitoringAuthMode,
): Effect.Effect<Option.Option<MonitoredSiteRow>, QueryError, Monitoring> =>
  Effect.gen(function* () {
    const site = yield* findSite(siteId);
    const expected = Option.isSome(site)
      ? site.value.management_token_digest
      : yield* sha256(DUMMY_TOKEN);
    const candidate = yield* sha256(token);
    const now = yield* Clock.currentTimeMillis;
    return Option.filter(
      site,
      (row) => token !== "" && secureCompare(expected, candidate) && ownershipRules[mode](row, now),
    );
  });
