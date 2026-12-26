/**
 * The ownership checks that fetch a proof: the recheck of a monitored site
 * and the proof of a pending browser setup. Port of `verify_ownership/2`,
 * `finalize_ownership_recheck/3` and `verify_pending_setup/2` of
 * `Isagentready.Monitoring`, and the verification half of
 * `Isagentready.Monitoring.Access`.
 *
 * The proof request goes through the pinned outbound transport (file) or
 * the `DnsResolver` service (DNS). The decision and the write happen after
 * the request, in one batch with a compare-and-set on every field that the
 * decision read, so no database lock spans a network request.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BatchError, QueryError } from "@isagentready/db/Errors";
import { Monitoring, type NewDelivery } from "@isagentready/db/Monitoring";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import { MonitoringAccessFlows, type SiteEvent } from "@isagentready/db/MonitoringAccessFlows";
import { signAccessDigest } from "@isagentready/db/AccessDigests";
import type {
  MonitoredSiteRow,
  MonitoringPendingSetupRow,
  WebsiteRow,
} from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import { emailKey, type InvalidEmailAddress } from "@isagentready/email-address";
import { OutboundTransport } from "@isagentready/outbound-transport";
import * as Result from "effect/Result";
import { constantTimeEqual } from "./Crypto.ts";
import { DnsResolver, verifyDnsProof } from "./DnsOwnership.ts";
import {
  AccessDenied,
  firstDenial,
  NotFound,
  ProofFailed,
  type ProofFailureReason,
} from "./Errors.ts";
import { accessEmailChangedEvent } from "./EventData.ts";
import {
  checkProofResponse,
  deriveChallenge,
  PROOF_REQUEST_OPTIONS,
  proofUrl,
  type RecheckOutcome,
  expiredChange,
  inRecheckPause,
  isUnverifiedClaim,
  proofStillCounts,
  recheckChange,
  siteChallenge,
  transportProofFailure,
  verifiedChange,
} from "./Ownership.ts";
import { ownershipEndAt } from "./Schedule.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import { issueToken } from "./Tokens.ts";
import { newBrowserSession } from "./SessionPolicy.ts";

type FileResult =
  | { readonly kind: "ok" }
  | { readonly kind: "not_found" }
  | { readonly kind: "response"; readonly failure: string }
  | { readonly kind: "transport"; readonly reason: ProofFailureReason };

/** Fetches and checks the proof file. */
const fileProof = (input: {
  readonly domain: string;
  readonly challengeExpiresAt: number | null;
  readonly expected: string;
  readonly now: number;
}): Effect.Effect<FileResult, never, OutboundTransport> =>
  Effect.gen(function* () {
    const transport = yield* OutboundTransport;
    const response = yield* Effect.result(
      transport.request(proofUrl(input.domain), "GET", PROOF_REQUEST_OPTIONS),
    );
    if (response._tag === "Failure") {
      return { kind: "transport", reason: transportProofFailure(response.failure) } as const;
    }
    if (response.success.status === 404) {
      return { kind: "not_found" } as const;
    }
    const failure = checkProofResponse({ ...input, response: response.success });
    return failure === undefined
      ? ({ kind: "ok" } as const)
      : ({ kind: "response", failure } as const);
  });

// ── Recheck of a monitored site ────────────────────────────────────────

/** The outcome of `recheckOwnership`. */
export type RecheckResult =
  | { readonly kind: "missing" }
  /** With `ifDue`: another recheck ran less than `RECHECK_INTERVAL_MS` ago. */
  | { readonly kind: "not_due" }
  | {
      /**
       * The site changed after the read. When the site lost its ownership
       * (a repeated message after the loss), `deliveries` holds the alert
       * deliveries of its latest run that no worker claimed yet.
       */
      readonly kind: "changed";
      readonly deliveries: ReadonlyArray<NewDelivery>;
    }
  | {
      readonly kind: "checked";
      readonly outcome: RecheckOutcome;
      readonly site: MonitoredSiteRow;
      /** One queue message each, for the alert of a lost ownership. */
      readonly deliveries: ReadonlyArray<NewDelivery>;
    };

type DnsResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ProofFailureReason | "expired" };

/** Port of `normalize_dns_ownership_result/1` with the exact failures of `finalize_ownership_recheck/3`. */
const dnsOutcome = (dns: DnsResult): RecheckOutcome => {
  if (dns.ok) {
    return { kind: "verified" };
  }
  const exact =
    dns.reason === "record_not_found" ||
    dns.reason === "invalid_proof" ||
    dns.reason === "wildcard_record";
  if (exact) {
    return { kind: "exact_failure", reason: dns.reason };
  }
  return {
    kind: "operational",
    reason: dns.reason === "expired" ? "temporarily_unavailable" : dns.reason,
  };
};

/**
 * Port of `normalize_file_ownership_result/5` with the exact failures of
 * `finalize_ownership_recheck/3`: only a missing file or a wrong body
 * counts; a status, a redirect or a content type can be an outage.
 */
const fileOutcome = (file: FileResult): RecheckOutcome => {
  switch (file.kind) {
    case "ok":
      return { kind: "verified" };
    case "not_found":
      return { kind: "exact_failure", reason: "file_not_found" };
    case "response":
    case "transport": {
      const reason = file.kind === "response" ? file.failure : file.reason;
      return reason === "invalid_proof"
        ? { kind: "exact_failure", reason: "invalid_proof" }
        : { kind: "operational", reason };
    }
  }
};

/** The outcome of the stored proof of a site. Port of `verify_stored_ownership/5`. */
const siteProofOutcome = (
  site: MonitoredSiteRow,
  website: WebsiteRow,
  now: number,
): Effect.Effect<
  RecheckOutcome,
  never,
  OutboundTransport | DnsResolver | SecureRandom.SecureRandom | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const secrets = yield* MonitoringSecrets;
    const input = {
      domain: website.domain,
      challengeExpiresAt: site.challenge_expires_at,
      expected: yield* siteChallenge(secrets.challengeKey, site),
      now,
    };
    return site.ownership_method === "dns"
      ? dnsOutcome(yield* verifyDnsProof(input))
      : fileOutcome(yield* fileProof(input));
  });

/** The unsent alert deliveries of a site that already lost ownership. */
const unsentAlert = (
  site: MonitoredSiteRow | null,
): Effect.Effect<ReadonlyArray<NewDelivery>, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (site?.status !== "ownership_lost") {
      return [];
    }
    const monitoring = yield* Monitoring;
    const latest = Option.getOrNull(yield* monitoring.latestRun(site.id));
    const unsent = latest === null ? null : yield* monitoring.unsentDeliveriesOfRun(latest.id);
    return unsent?.deliveries ?? [];
  });

/** The answer to a recheck that lost the compare-and-set. */
const changedResult = (siteId: string): Effect.Effect<RecheckResult, QueryError, Monitoring> =>
  Effect.gen(function* () {
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(siteId));
    return { kind: "changed", deliveries: yield* unsentAlert(site) };
  });

/** A valid proof tries its write again at most this many times after a conflict. */
const RENEWAL_RETRIES = 3;

/**
 * Stores a valid proof after its write lost the compare-and-set, for example
 * to a check that got a temporary fault. It reads the site again and decides
 * again for that row. The write checks each field of that row, so a change
 * after the read gives a new conflict. `checked` is the row of the proof
 * request: a proof that does not count for the new row is not stored.
 */
const renewAfterConflict = (
  checked: MonitoredSiteRow,
  retries: number,
): Effect.Effect<RecheckResult, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (retries === 0) {
      return yield* changedResult(checked.id);
    }
    const monitoring = yield* Monitoring;
    const current = Option.getOrNull(yield* monitoring.getSite(checked.id));
    const now = yield* Clock.currentTimeMillis;
    if (current === null || !proofStillCounts(checked, current, now)) {
      return { kind: "changed", deliveries: yield* unsentAlert(current) };
    }
    const { changes, events } = yield* verifiedChange(current, now);
    return yield* monitoring
      .changeSite(
        current,
        changes,
        Arr.map(events, (event) => ({ ...event, occurredAt: now })),
      )
      .pipe(
        Effect.map((site): RecheckResult => ({
          kind: "checked",
          outcome: { kind: "verified" },
          site,
          deliveries: [],
        })),
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          renewAfterConflict(checked, retries - 1),
        ),
      );
  });

/**
 * True when a repeated message must not check the site again. The site can
 * pause or expire while its message waits, so the status does not count.
 * Only a site that lost its ownership is never early: its repeated message
 * must give the unsent deliveries of the alert.
 */
const isEarly = (site: MonitoredSiteRow, now: number): boolean =>
  site.status !== "ownership_lost" && inRecheckPause(site.ownership_checked_at, now);

/**
 * Checks the stored proof of a site and records the outcome: a pass renews
 * the ownership for 30 days, the third exact failure loses it (with the
 * `ownership_lost` event and alert), an operational failure moves only the
 * check time. Port of `verify_ownership/2`.
 *
 * Trigger: the site Durable Object alarm at `Schedule.ownershipRecheckAt`,
 * an owner request (`requestOwnedRecheck`), or the API `verify` endpoint, as
 * a queue message `{ siteId }`. Retry: an `operational` outcome may retry 3
 * times (`OwnershipVerificationJob`, `max_attempts: 3`); every outcome is
 * safe to repeat, because the batch fails when the site changed after the
 * read. A failure then gives `changed`. A valid proof goes to
 * `renewAfterConflict`.
 */
export const recheckOwnership = (
  siteId: string,
  { ifDue = false }: { readonly ifDue?: boolean } = {},
): Effect.Effect<
  RecheckResult,
  QueryError,
  | Monitoring
  | Scanning
  | OutboundTransport
  | DnsResolver
  | SecureRandom.SecureRandom
  | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const site = Option.getOrNull(yield* monitoring.getSite(siteId));
    const website =
      site === null ? null : Option.getOrNull(yield* (yield* Scanning).getWebsite(site.website_id));
    if (site === null || website === null) {
      return { kind: "missing" } as const;
    }
    const now = yield* Clock.currentTimeMillis;
    if (ifDue && isEarly(site, now)) {
      return { kind: "not_due" } as const;
    }
    const outcome = yield* siteProofOutcome(site, website, now);
    const change = yield* recheckChange(site, outcome, now);
    if (change.kind === "ignored") {
      // The site can change during the request, and the next alarm reads this row.
      const current = Option.getOrNull(yield* monitoring.getSite(siteId));
      return current === null
        ? ({ kind: "missing" } as const)
        : ({
            kind: "checked",
            outcome,
            site: current,
            deliveries: yield* unsentAlert(current),
          } as const);
    }
    const written =
      change.kind === "ownership_lost"
        ? monitoring.markOwnershipLost({
            snapshot: site,
            changes: change.changes,
            event: { ...change.event, occurredAt: now },
            alert: change.alert,
          })
        : Effect.gen(function* () {
            const updated = yield* monitoring.changeSite(
              site,
              change.changes,
              Arr.map(change.events, (event) => ({ ...event, occurredAt: now })),
            );
            return { site: updated, deliveries: yield* unsentAlert(updated) };
          });
    return yield* written.pipe(
      Effect.map((result): RecheckResult => ({ kind: "checked", outcome, ...result })),
      Effect.catchTag("@isagentready/db/BatchConflict", () =>
        outcome.kind === "verified"
          ? renewAfterConflict(site, RENEWAL_RETRIES)
          : changedResult(siteId),
      ),
    );
  });

/** The end of an expired ownership tries its write again at most this many times after a conflict. */
const EXPIRY_RETRIES = 3;

/**
 * Ends the ownership of a site that expired without a new proof, with the
 * `ownership_lost` event and alert. A site with an ownership that is not at
 * its end stays as it is. Every step is safe to repeat: the batch checks each
 * field of the row that the decision read, so a proof that renews the
 * ownership at the same time wins, and a second alarm writes nothing. A site
 * that already lost its ownership gives the deliveries that no worker
 * claimed, so a lost queue message goes out again.
 */
export const endExpiredOwnership = (
  site: MonitoredSiteRow,
  now: number,
  retries: number = EXPIRY_RETRIES,
): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly deliveries: ReadonlyArray<NewDelivery> },
  QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const endAt = ownershipEndAt(site);
    if (endAt === null || endAt > now || retries === 0) {
      return { site, deliveries: yield* unsentAlert(site) };
    }
    const monitoring = yield* Monitoring;
    const change = yield* expiredChange(site);
    return yield* monitoring
      .markOwnershipLost({
        snapshot: site,
        changes: change.changes,
        event: { ...change.event, occurredAt: now },
        alert: change.alert,
      })
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          Effect.gen(function* () {
            const current = yield* monitoring.getSite(site.id);
            return Option.isNone(current)
              ? { site, deliveries: [] }
              : yield* endExpiredOwnership(current.value, now, retries - 1);
          }),
        ),
      );
  });

// ── Proof of a pending setup ───────────────────────────────────────────

interface DenialSession {
  readonly revoked_at: number | null;
  readonly idle_expires_at: number;
  readonly expires_at: number;
  readonly email_digest: Uint8Array;
  readonly email_digest_key_id: string | null;
}

/** The session part of `authorize_pending_verification/4`. */
const sessionDenial = (
  session: DenialSession,
  setup: MonitoringPendingSetupRow,
  now: number,
): AccessDenied["reason"] | null => {
  const active =
    session.revoked_at === null && session.idle_expires_at > now && session.expires_at > now;
  if (!active) {
    return session.revoked_at === null ? "expired" : "not_authorized";
  }
  const sameDigest =
    session.email_digest_key_id === setup.email_digest_key_id &&
    constantTimeEqual(setup.email_digest, session.email_digest);
  return sameDigest ? null : "not_authorized";
};

/** Only a recovery can replace an owner who already proved control. */
const setupDenial = (
  setup: MonitoringPendingSetupRow,
  site: MonitoredSiteRow | null,
  now: number,
): AccessDenied["reason"] | null =>
  firstDenial([
    [setup.purpose !== "setup" && setup.purpose !== "recovery", "not_authorized"],
    [setup.cancelled_at !== null || setup.consumed_at !== null, "expired"],
    [setup.state !== "proof_pending" || setup.proof_method === null, "not_authorized"],
    [(setup.challenge_expires_at ?? now) <= now || setup.expires_at <= now, "expired"],
    [setup.purpose === "setup" && site !== null && !isUnverifiedClaim(site), "not_authorized"],
  ]);

/** The checks of the session and the setup. Port of `authorize_pending_verification/4`. */
const pendingVerificationDenial = (input: {
  readonly session: DenialSession;
  readonly setup: MonitoringPendingSetupRow;
  readonly site: MonitoredSiteRow | null;
  readonly now: number;
}): AccessDenied["reason"] | null =>
  sessionDenial(input.session, input.setup, input.now) ??
  setupDenial(input.setup, input.site, input.now);

/** The answer of a passed setup proof. */
export interface PendingVerification {
  readonly siteId: string;
  /** The raw token of the new site session. The caller puts it in a cookie and forgets it. */
  readonly sessionToken: string;
  /** The previous access address of a recovered site, for the security notice. */
  readonly securityNotice: { readonly to: string; readonly locale: "en" | "nl" } | null;
}

/**
 * Checks the selected proof of a pending setup and activates the site with
 * a new site session. Port of `verify_pending_setup/2`.
 */
export const verifyPendingSetup = (
  sessionId: string,
): Effect.Effect<
  PendingVerification,
  AccessDenied | ProofFailed | NotFound | QueryError,
  | MonitoringAccess
  | MonitoringAccessFlows
  | Monitoring
  | Scanning
  | OutboundTransport
  | DnsResolver
  | SecureRandom.SecureRandom
  | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const access = yield* MonitoringAccess;
    const denied = (reason: AccessDenied["reason"]) => new AccessDenied({ reason });
    const session = Option.getOrNull(yield* access.session(sessionId));
    if (session === null || session.pending_setup_id === null) {
      return yield* denied("not_authorized");
    }
    const setup = Option.getOrNull(yield* access.pendingSetup(session.pending_setup_id));
    const website =
      setup === null
        ? null
        : Option.getOrNull(yield* (yield* Scanning).getWebsite(setup.website_id));
    if (setup === null || website === null) {
      return yield* denied("not_authorized");
    }
    const monitoring = yield* Monitoring;
    const site = Option.getOrNull(yield* monitoring.getSiteByWebsite(website.id));
    const now = yield* Clock.currentTimeMillis;
    const denial = pendingVerificationDenial({ session, setup, site, now });
    if (denial !== null) {
      return yield* denied(denial);
    }
    const secrets = yield* MonitoringSecrets;
    const challenge = yield* deriveChallenge(secrets.challengeKey, {
      kind: "pending_setup",
      id: setup.id,
      version: setup.proof_version,
    });
    const failure = yield* pendingProofFailure(setup, website.domain, challenge, now);
    if (failure !== null) {
      return yield* failure === "expired"
        ? denied("expired")
        : new ProofFailed({ reason: failure });
    }
    const proof = { sessionId, setup, website, challenge };
    return yield* finalize({ ...proof, site }).pipe(
      Effect.catchTag("@isagentready/db/BatchConflict", (conflict) =>
        Effect.gen(function* () {
          // A claim can arrive during the proof request. Retry the write once with the same proof.
          if (site !== null || setup.purpose !== "setup") {
            return yield* conflict;
          }
          const claim = Option.getOrNull(yield* monitoring.getSiteByWebsite(website.id));
          if (claim === null || !isUnverifiedClaim(claim)) {
            return yield* conflict;
          }
          return yield* finalize({ ...proof, site: claim });
        }),
      ),
      Effect.mapError(() => denied("not_authorized")),
    );
  });

const pendingProofFailure = (
  setup: MonitoringPendingSetupRow,
  domain: string,
  challenge: string,
  now: number,
): Effect.Effect<
  ProofFailureReason | "expired" | null,
  never,
  OutboundTransport | DnsResolver | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    if (setup.proof_method === "dns") {
      const dns = yield* verifyDnsProof({
        domain,
        challengeExpiresAt: setup.challenge_expires_at,
        expected: challenge,
        now,
      });
      return dns.ok ? null : dns.reason;
    }
    const file = yield* fileProof({
      domain,
      challengeExpiresAt: setup.challenge_expires_at,
      expected: challenge,
      now,
    });
    switch (file.kind) {
      case "ok":
        return null;
      case "not_found":
        return "file_not_found";
      case "response":
        return file.failure === "challenge_expired" ? "expired" : "invalid_proof";
      case "transport":
        return file.reason;
    }
  });

const securityNoticeOf = (site: MonitoredSiteRow | null): PendingVerification["securityNotice"] =>
  site === null || site.access_email === null
    ? null
    : { to: site.access_email, locale: site.locale };

const accessEmailEventOf = (
  site: MonitoredSiteRow | null,
  setup: MonitoringPendingSetupRow,
  key: string,
): Effect.Effect<SiteEvent | null> =>
  site === null || site.access_email_key === key
    ? Effect.succeed(null)
    : accessEmailChangedEvent(setup.id, setup.email);

const finalize = (input: {
  readonly sessionId: string;
  readonly setup: MonitoringPendingSetupRow;
  readonly website: WebsiteRow;
  readonly site: MonitoredSiteRow | null;
  readonly challenge: string;
}): Effect.Effect<
  PendingVerification,
  BatchError | InvalidEmailAddress,
  MonitoringAccessFlows | SecureRandom.SecureRandom | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const { setup, site } = input;
    const secrets = yield* MonitoringSecrets;
    const random = yield* SecureRandom.SecureRandom;
    const key = Result.getOrElse(emailKey(setup.email), () => setup.email_key);
    // The management token of a browser site is never shown: only its digest exists.
    const management = yield* issueToken("management");
    const browser = yield* newBrowserSession;
    const target =
      site === null
        ? { kind: "new" as const, id: yield* random.uuidV4() }
        : { kind: "existing" as const, row: site };
    yield* (yield* MonitoringAccessFlows).finalizePendingVerification({
      sessionId: input.sessionId,
      setup,
      website: { id: input.website.id, url: input.website.url, domain: input.website.domain },
      site: target,
      challenge: input.challenge,
      managementDigest: management.digest,
      emailDigest: yield* signAccessDigest(secrets.accessDigestKeys, key),
      channel: { id: yield* random.uuidV4(), requestId: yield* random.uuidV4() },
      accessEmailEvent: yield* accessEmailEventOf(site, setup, key),
      session: browser.session,
    });
    return {
      siteId: target.kind === "new" ? target.id : target.row.id,
      sessionToken: browser.rawToken,
      securityNotice: securityNoticeOf(site),
    };
  });
