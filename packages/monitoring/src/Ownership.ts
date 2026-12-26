/**
 * Ownership proof by a file on the site: the challenge, the proof URL, the
 * strict check of the proof response, and the state change after a
 * recheck. Port of `Isagentready.Monitoring.Ownership` and the recheck rules
 * of `Isagentready.Monitoring` (`verify_locked_ownership/2`,
 * `record_exact_proof_failure/3`, `record_operational_ownership_check/3`).
 */
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type { SiteChanges } from "@isagentready/db/Monitoring";
import type { SiteEvent, SiteProof } from "@isagentready/db/MonitoringAccessFlows";
import type { MonitoredSiteRow } from "@isagentready/db/Rows";
import type { TransportOptions, TransportResponse } from "@isagentready/outbound-transport";
import type { RequestError } from "@isagentready/outbound-transport/errors";
import { auditUserAgent } from "@isagentready/scanner/identity";
import { hmacSha256, utf8 } from "./Crypto.ts";
import type { ProofFailureReason } from "./Errors.ts";
import { opaqueKey } from "./EventData.ts";
import { RECHECK_INTERVAL_MS } from "./Schedule.ts";
import type { SecretKey } from "./Secrets.ts";
import { isoMicros } from "./Values.ts";

export const PROOF_PATH = "/.well-known/isagentready-verification.txt";
const CHALLENGE_PREFIX = "isagentready-domain-verification=";
const ACCEPTED_CONTENT_TYPES = ["text/plain", "application/octet-stream"];

/** An ownership stays valid this long after a passed proof. Port of `@ownership_lifetime_seconds`. */
export const OWNERSHIP_LIFETIME_MS = 30 * 86_400_000;

/** The third failed exact proof loses the ownership. */
export const OWNERSHIP_FAILURE_LIMIT = 3;

/** Failed checks can also move a claim that never passed a proof to `ownership_lost`. */
export const isUnverifiedClaim = (
  site: Pick<MonitoredSiteRow, "status" | "ownership_verified_at">,
): boolean =>
  site.ownership_verified_at === null &&
  (site.status === "pending" || site.status === "ownership_lost");

/** The limit of a proof response body. Port of `@ownership_response_limit`. */
export const PROOF_RESPONSE_LIMIT = 16_384;

/**
 * The transport options of a proof request: no redirect, no retry, short
 * timeouts, a small body, and the IsAgentReady audit user agent. Port of the
 * options of `verify_stored_ownership/5`.
 */
export const PROOF_REQUEST_OPTIONS: TransportOptions = {
  headers: [["user-agent", auditUserAgent]],
  maxBodySize: PROOF_RESPONSE_LIMIT,
  maxRedirects: 0,
  maxRetries: 0,
  connectTimeoutMillis: 3000,
  receiveTimeoutMillis: 5000,
  totalTimeoutMillis: 10_000,
};

/** The exact HTTPS URL of the proof file. Port of `proof_url/1`. */
export const proofUrl = (domain: string): string => `https://${domain}${PROOF_PATH}`;

/** The subject of a derived challenge. */
export type ChallengeSubject =
  | { readonly kind: "site"; readonly id: string; readonly version: number }
  | { readonly kind: "pending_setup"; readonly id: string; readonly version: number };

/**
 * The challenge of a site version or a pending setup version under the
 * dedicated challenge key. Port of `challenge/2`.
 */
export const deriveChallenge = (key: SecretKey, subject: ChallengeSubject): Effect.Effect<string> =>
  Effect.map(
    hmacSha256(
      key.secret,
      subject.kind === "site"
        ? `${subject.id}:${subject.version}`
        : `pending:${subject.id}:${subject.version}`,
    ),
    (tag) => CHALLENGE_PREFIX + Base64Url.encode(tag),
  );

/** The stored challenge of a site, or its derived challenge. Port of `challenge/2` for a site. */
export const siteChallenge = (
  key: SecretKey,
  site: Pick<MonitoredSiteRow, "id" | "ownership_token_version" | "ownership_challenge">,
): Effect.Effect<string> =>
  site.ownership_challenge !== null && site.ownership_challenge !== ""
    ? Effect.succeed(site.ownership_challenge)
    : deriveChallenge(key, { kind: "site", id: site.id, version: site.ownership_token_version });

/**
 * The proof of a site to store when its token version goes up: a site without
 * a stored proof has a proof by file with its derived challenge.
 */
export const siteProof = (
  key: SecretKey,
  site: Pick<
    MonitoredSiteRow,
    "id" | "ownership_token_version" | "ownership_method" | "ownership_challenge"
  >,
): Effect.Effect<SiteProof> =>
  Effect.map(siteChallenge(key, site), (challenge) => ({
    method: site.ownership_method ?? "file",
    challenge,
  }));

const WHITE_SPACE_EDGES = /^\p{White_Space}+|\p{White_Space}+$/gu;

/** Trims Unicode White_Space, as Elixir `String.trim/1` does. */
export const unicodeTrim = (text: string): string => Str.replace(WHITE_SPACE_EDGES, "")(text);

/** The UTF-8 text of bytes, or `undefined` for bytes that are not valid UTF-8. */
export const strictUtf8 = (bytes: Uint8Array): string | undefined => {
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const again = utf8(text);
  return again.length === bytes.length && again.every((byte, index) => byte === bytes[index])
    ? text
    : undefined;
};

/** The reasons of a proof response that is not the exact proof. */
export type ProofResponseFailure =
  | "challenge_expired"
  | "invalid_status"
  | "cross_host_redirect"
  | "invalid_proof_url"
  | "invalid_content_type"
  | "invalid_proof";

const hostOf = (text: string): string | undefined =>
  URL.canParse(text) ? Str.toLowerCase(new URL(text).hostname) : undefined;

const checkFinalUrl = (finalUrl: string, domain: string): ProofResponseFailure | undefined => {
  if (!URL.canParse(finalUrl)) {
    return "invalid_proof_url";
  }
  const url = new URL(finalUrl);
  if (url.protocol !== "https:" || url.hostname === "") {
    return "invalid_proof_url";
  }
  const sameHost = Str.toLowerCase(url.hostname) === hostOf(`https://${domain}/`);
  if (!sameHost) {
    return "cross_host_redirect";
  }
  // A query or a fragment, also an empty one, is not the exact proof URL.
  return url.pathname === PROOF_PATH && !Str.includes("?")(finalUrl) && !Str.includes("#")(finalUrl)
    ? undefined
    : "invalid_proof_url";
};

const contentType = (headers: Readonly<Record<string, string>>): string => {
  const value = Option.getOrElse(Rec.get(headers, "content-type"), () => "");
  return Str.toLowerCase(unicodeTrim(Str.split(";")(value)[0] ?? ""));
};

/**
 * Checks a proof response: the challenge has not expired, the status is
 * 200, the final URL is the exact proof URL on the claimed host, the content
 * type is `text/plain` or `application/octet-stream`, and the trimmed UTF-8
 * body equals the challenge. Port of `validate_response/5`.
 */
export const checkProofResponse = (input: {
  readonly challengeExpiresAt: number | null;
  readonly domain: string;
  readonly response: Pick<TransportResponse, "status" | "headers" | "body" | "finalUrl">;
  readonly now: number;
  readonly expected: string;
}): ProofResponseFailure | undefined => {
  if (input.challengeExpiresAt === null || input.challengeExpiresAt <= input.now) {
    return "challenge_expired";
  }
  if (input.response.status !== 200) {
    return "invalid_status";
  }
  const urlFailure = checkFinalUrl(input.response.finalUrl, input.domain);
  if (urlFailure !== undefined) {
    return urlFailure;
  }
  if (!ACCEPTED_CONTENT_TYPES.includes(contentType(input.response.headers))) {
    return "invalid_content_type";
  }
  const body = strictUtf8(input.response.body);
  return body !== undefined && unicodeTrim(body) === input.expected ? undefined : "invalid_proof";
};

const UNSAFE_TRANSPORT_ERRORS = new Set([
  "PrivateAddress",
  "InvalidUrl",
  "InvalidScheme",
  "MissingHost",
  "UrlHasCredentials",
  "InvalidPort",
  "RedirectDowngrade",
  "CrossOriginRedirect",
  "TooManyRedirects",
  "RedirectLoop",
  "InvalidRedirect",
  "PostRedirectNotAllowed",
]);

/**
 * The proof result of a transport failure: a refused destination is an
 * unsafe target, a body over the limit is an invalid proof, every other
 * failure is temporary. Port of `pending_transport_reason/1`.
 */
export const transportProofFailure = (error: RequestError): ProofFailureReason => {
  const name = Str.slice(error._tag, "@isagentready/outbound-transport/".length);
  if (name === "BodyTooLarge") {
    return "invalid_proof";
  }
  return UNSAFE_TRANSPORT_ERRORS.has(name) ? "unsafe_target" : "temporarily_unavailable";
};

// ── Recheck of a verified site ─────────────────────────────────────────

/**
 * The outcome of one ownership recheck:
 *
 * - `verified`: the exact proof passed.
 * - `exact_failure`: the proof is missing or wrong (`record_not_found`,
 *   `file_not_found`, `invalid_proof`). These count toward the loss.
 * - `operational`: the check could not decide (timeout, unsafe target,
 *   wrong content type, redirect). Only the check time moves.
 */
export type RecheckOutcome =
  | { readonly kind: "verified" }
  | { readonly kind: "exact_failure"; readonly reason: ProofFailureReason }
  | { readonly kind: "operational"; readonly reason: string };

/** The site fields that a recheck decision reads. */
export type RecheckSite = Pick<
  MonitoredSiteRow,
  | "id"
  | "status"
  | "ownership_token_version"
  | "ownership_method"
  | "ownership_checked_at"
  | "ownership_verified_at"
  | "challenge_expires_at"
  | "ownership_failure_count"
  | "ownership_failed_at"
>;

/** The writes of a recheck. `ignored` writes nothing. */
export type RecheckChange =
  | { readonly kind: "ignored" }
  | {
      readonly kind: "update";
      readonly changes: SiteChanges;
      readonly events: ReadonlyArray<SiteEvent>;
    }
  | {
      readonly kind: "ownership_lost";
      readonly changes: SiteChanges;
      readonly event: SiteEvent;
      /** The alert of the episode: the same key as the event. */
      readonly alert: { readonly eventKey: string; readonly payload: unknown };
    };

/**
 * The key of an ownership episode. Port of `ownership_event_key/2`. The
 * marker is the first of the check time, the verification time, the
 * challenge expiry and the failure count.
 */
export const ownershipEpisodeKey = (
  site: RecheckSite,
  state: "verified" | "lost",
): Effect.Effect<string> => {
  const time = site.ownership_checked_at ?? site.ownership_verified_at ?? site.challenge_expires_at;
  // Elixir interpolates the DateTime, which writes a space between the date and the time.
  const marker =
    time === null ? `${site.ownership_failure_count}` : Str.replace("T", " ")(isoMicros(time));
  return opaqueKey(
    `ownership-${state}`,
    `${site.id}:${site.ownership_token_version}:${site.status}:${marker}`,
  );
};

/** The writes of a passed proof: the ownership holds for 30 days from `now`, without failures. */
export const verifiedChange = (
  site: RecheckSite,
  now: number,
): Effect.Effect<Extract<RecheckChange, { readonly kind: "update" }>> =>
  Effect.gen(function* () {
    const expiry = now + OWNERSHIP_LIFETIME_MS;
    const status = site.status === "paused" ? "paused" : "verified";
    const regained =
      (site.status === "pending" || site.status === "ownership_lost") && status === "verified";
    const events: ReadonlyArray<SiteEvent> = regained
      ? [
          {
            kind: "ownership_verified",
            eventKey: yield* ownershipEpisodeKey(site, "verified"),
            data: { method: site.ownership_method === "dns" ? "dns" : "file" },
          },
        ]
      : [];
    return {
      kind: "update",
      changes: {
        status,
        ownership_verified_at: now,
        ownership_checked_at: now,
        ownership_expires_at: expiry,
        challenge_expires_at: expiry,
        ownership_failure_count: 0,
        ownership_failed_at: null,
      },
      events,
    };
  });

/**
 * True when a proof that passed for the row `checked` also counts for the
 * later row `current` of the same site. The site id fixes the domain. The
 * other fields that the proof depends on are:
 *
 * - `ownership_token_version`: each claim, recovery, new challenge and change of
 *   the access e-mail raises it.
 * - `ownership_method`: a proof by file says nothing about DNS, and the reverse.
 * - `ownership_challenge`: the exact value that the check compared. `null`
 *   means the challenge that the id and the token version give.
 * - `challenge_expires_at`: an expired challenge proves nothing.
 * - `status` and `ownership_failure_count`: an ownership that failed checks
 *   ended needs a new check. The end of an expired ownership says nothing
 *   about the proof, so a valid proof still counts.
 * - `ownership_verified_at`: another proof passed after the read. The site
 *   then needs no renewal, or it lost and regained its ownership. A loss
 *   changes no other field of this list after the site regains it.
 */
export const proofStillCounts = (
  checked: MonitoredSiteRow,
  current: MonitoredSiteRow,
  now: number,
): boolean =>
  current.id === checked.id &&
  current.ownership_token_version === checked.ownership_token_version &&
  current.ownership_method === checked.ownership_method &&
  current.ownership_challenge === checked.ownership_challenge &&
  current.challenge_expires_at !== null &&
  current.challenge_expires_at > now &&
  (current.status !== "ownership_lost" ||
    current.ownership_failure_count < OWNERSHIP_FAILURE_LIMIT) &&
  current.ownership_verified_at === checked.ownership_verified_at;

/** True less than `RECHECK_INTERVAL_MS` after `time`. */
export const inRecheckPause = (time: number | null, now: number): boolean =>
  time !== null && now < time + RECHECK_INTERVAL_MS;

/** The site fields of each lost ownership: the status, and no schedule. */
const LOST_FIELDS = {
  status: "ownership_lost",
  schedule: null,
  next_run_at: null,
  deferred_scheduled_for: null,
} as const satisfies SiteChanges;

type LostChange = Extract<RecheckChange, { readonly kind: "ownership_lost" }>;

/** The writes of a lost ownership, with the event and the alert of the episode. */
const lostChange = (
  site: RecheckSite,
  eventKey: string,
  changes: SiteChanges,
  details: { readonly reason?: "expired" } = {},
): LostChange => ({
  kind: "ownership_lost",
  changes,
  event: { kind: "ownership_lost", eventKey, data: {} },
  alert: {
    eventKey,
    payload: { schema_version: "1", site_id: site.id, event: "ownership_lost", ...details },
  },
});

/**
 * The writes of an ownership that expired without a new proof. No check
 * failed, so the failure count and the check time stay. The key holds the
 * expiry: each new proof moves it, so each expiry has its own event.
 */
export const expiredChange = (
  site: RecheckSite & Pick<MonitoredSiteRow, "ownership_expires_at">,
): Effect.Effect<LostChange> =>
  Effect.map(
    opaqueKey(
      "ownership-expired",
      `${site.id}:${site.ownership_token_version}:${site.ownership_expires_at}`,
    ),
    (eventKey) => lostChange(site, eventKey, LOST_FIELDS, { reason: "expired" }),
  );

const failureChange = (site: RecheckSite, now: number): Effect.Effect<RecheckChange> =>
  Effect.gen(function* () {
    if (inRecheckPause(site.ownership_failed_at, now)) {
      // The owner can ask for many checks in a short time. They count as one
      // failure. Without a write, a check that finds the proof at the same
      // time still passes its compare-and-set.
      return { kind: "ignored" };
    }
    const failures = site.ownership_failure_count + 1;
    if (failures < OWNERSHIP_FAILURE_LIMIT) {
      return {
        kind: "update",
        changes: {
          ownership_checked_at: now,
          ownership_failure_count: failures,
          ownership_failed_at: now,
        },
        events: [],
      };
    }
    const lost: SiteChanges = {
      ...LOST_FIELDS,
      ownership_checked_at: now,
      ownership_failure_count: failures,
      ownership_failed_at: now,
    };
    if (site.status === "ownership_lost") {
      // Port of the known behaviour: a site that lost its ownership before
      // gets the count without a new event or alert.
      return { kind: "update", changes: lost, events: [] };
    }
    return lostChange(site, yield* ownershipEpisodeKey(site, "lost"), lost);
  });

/** The writes of a recheck outcome at `now`. */
export const recheckChange = (
  site: RecheckSite,
  outcome: RecheckOutcome,
  now: number,
): Effect.Effect<RecheckChange> => {
  switch (outcome.kind) {
    case "verified":
      return verifiedChange(site, now);
    case "exact_failure":
      return failureChange(site, now);
    case "operational":
      return Effect.succeed({ kind: "update", changes: { ownership_checked_at: now }, events: [] });
  }
};
