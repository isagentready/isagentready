/**
 * Passwordless browser access to monitoring: single-use e-mail links,
 * browser sessions, proof selection, reauthentication, change of the access
 * e-mail, the workspace and the legacy token migration. Port of
 * `Isagentready.Monitoring.Access` above the data functions of
 * `@isagentready/db/MonitoringAccess` and `MonitoringAccessFlows`.
 *
 * Every request for a link answers the same way whether or not an e-mail
 * goes out, so the answer does not tell whether an address or a site
 * exists. The link token exists only in memory between the issue and the
 * e-mail (`deliverAccessEmail`); the database stores its SHA-256.
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import { accessDigests, signAccessDigest, type AccessDigest } from "@isagentready/db/AccessDigests";
import type { BatchError, QueryError } from "@isagentready/db/Errors";
import { Monitoring } from "@isagentready/db/Monitoring";
import { MonitoringAccess, type RequestInput } from "@isagentready/db/MonitoringAccess";
import { Scanning } from "@isagentready/db/Scanning";
import { type ConsumeClause, MonitoringAccessFlows } from "@isagentready/db/MonitoringAccessFlows";
import type {
  MonitoredSiteRow,
  MonitoringAccessRequestRow,
  MonitoringAccountRow,
  MonitoringBrowserSessionRow,
  MonitoringPendingSetupRow,
} from "@isagentready/db/Rows";
import { type EmailAddress, parseEmailAddress } from "@isagentready/email-address";
import { actorTarget, authorizationStatements, type SiteActor } from "./Actors.ts";
import { constantTimeEqual, constantTimeEqualText } from "./Crypto.ts";
import { recordName } from "./DnsOwnership.ts";
import { accessEmail, accessEmailChanged } from "./Emails.ts";
import { AccessDenied, firstDenial, InvalidInput, NotFound, RateLimited } from "./Errors.ts";
import { accessEmailChangedEvent } from "./EventData.ts";
import { deriveChallenge, proofUrl, siteProof } from "./Ownership.ts";
import { PROOF_CHALLENGE_LIFETIME_MS } from "./SessionPolicy.ts";
import {
  ACCESS_REQUEST_LIFETIME_MS,
  freshSince,
  isPendingSetupOpen,
  isSessionActive,
  isSessionFresh,
  isTouchDue,
  PENDING_SETUP_LIFETIME_MS,
  newBrowserSession,
  touchedIdleExpiry,
} from "./SessionPolicy.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import {
  AccessRateLimiter,
  isRetryableMail,
  Mailer,
  type MailFailed,
  MonitoringConfig,
  SecurityReporter,
  WebsiteDirectory,
} from "./Services.ts";
import { hasCurrentOwnership, isUuid } from "./Sites.ts";
import { issueToken, presentedTokenDigest } from "./Tokens.ts";

type Locale = "en" | "nl";

const normalizeLocale = (value: unknown): Locale => (value === "nl" ? "nl" : "en");

const denied = (reason: AccessDenied["reason"]): AccessDenied => new AccessDenied({ reason });

/**
 * An issued link: the request row and the raw token. The caller passes it
 * to `deliverAccessEmail` in the same request (for example in `waitUntil`)
 * and never stores it.
 */
export interface AccessIssuance {
  readonly request: MonitoringAccessRequestRow;
  readonly rawToken: string;
  readonly locale: Locale;
}

/** The answer of a link request. `issuance` is null when no e-mail goes out. */
export interface LinkRequestResult {
  readonly issuance: AccessIssuance | null;
}

// ── Helpers ────────────────────────────────────────────────────────────

const parseEmail = (email: unknown): Effect.Effect<EmailAddress, InvalidInput> =>
  typeof email === "string" && email.length <= 320
    ? Effect.mapError(
        Effect.fromResult(parseEmailAddress(email)),
        () => new InvalidInput({ field: "email", code: "invalid_email" }),
      )
    : Effect.fail(new InvalidInput({ field: "email", code: "invalid_email" }));

/** The write digest and every read digest of an e-mail key. */
const digestsOf = (
  key: string,
): Effect.Effect<
  { readonly write: AccessDigest; readonly read: ReadonlyArray<AccessDigest> },
  never,
  MonitoringSecrets
> =>
  Effect.gen(function* () {
    const secrets = yield* MonitoringSecrets;
    return {
      write: yield* signAccessDigest(secrets.accessDigestKeys, key),
      read: yield* accessDigests(secrets.accessDigestKeys, key),
    };
  });

/** True when a stored digest is one of `digests`, compared in constant time. */
const digestIn = (
  stored: { readonly keyId: string | null; readonly digest: Uint8Array } | null,
  digests: ReadonlyArray<AccessDigest>,
): boolean =>
  Arr.reduce(digests, false, (matched, candidate) => {
    const equal =
      stored !== null &&
      stored.keyId === candidate.keyId &&
      constantTimeEqual(candidate.digest, stored.digest);
    return equal || matched;
  });

const rateLimit = (
  key: string,
  scope: string,
  ip: string,
): Effect.Effect<void, RateLimited, AccessRateLimiter | MonitoringSecrets> =>
  Effect.gen(function* () {
    const { write } = yield* digestsOf(key);
    yield* (yield* AccessRateLimiter).check({ emailDigest: write.digest, scope, ip });
  });

const issued = (
  request: MonitoringAccessRequestRow,
  rawToken: string,
  locale: Locale,
): LinkRequestResult => ({ issuance: { request, rawToken, locale } });

/**
 * Issues a link of a subject without a session check. A batch failure
 * (the subject changed) gives no link: the answer stays the same.
 */
const issueOptionalLink = (
  subject: RequestInput["subject"],
  purpose: MonitoringAccessRequestRow["purpose"],
  address: EmailAddress,
  locale: Locale,
  authorization?: RequestInput["authorization"],
): Effect.Effect<
  LinkRequestResult,
  never,
  MonitoringAccess | MonitoringSecrets | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const digests = yield* digestsOf(address.key);
    const token = yield* issueToken("access");
    const now = yield* Clock.currentTimeMillis;
    const request = yield* (yield* MonitoringAccess)
      .issueSubjectRequest({
        authorization,
        subject,
        purpose,
        email: address.entered,
        emailDigest: digests.write,
        tokenDigest: token.digest,
        expiresAt: now + ACCESS_REQUEST_LIFETIME_MS,
      })
      .pipe(Effect.option);
    return Option.isNone(request) ? { issuance: null } : issued(request.value, token.raw, locale);
  });

/** The site of an access e-mail: its digest matches. Port of `access_email_matches?/2`. */
const accessEmailMatches = (
  site: MonitoredSiteRow,
  digests: ReadonlyArray<AccessDigest>,
): boolean =>
  site.access_email_digest !== null &&
  digestIn({ keyId: site.access_email_digest_key_id, digest: site.access_email_digest }, digests);

/**
 * A site without an access e-mail and a verified e-mail channel of the
 * address. Port of `legacy_channel_matches?/4`, by the canonical key.
 */
const legacyChannelMatches = (
  site: MonitoredSiteRow,
  key: string,
): Effect.Effect<boolean, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (site.access_email_digest !== null) {
      return false;
    }
    const channels = yield* (yield* Monitoring).channels(site.id);
    return Arr.reduce(
      channels,
      false,
      (matched, channel) =>
        (channel.kind === "email" &&
          channel.status === "verified" &&
          constantTimeEqualText(key, channel.target_key)) ||
        matched,
    );
  });

// ── Link requests ──────────────────────────────────────────────────────

/**
 * Asks for a setup link (a new site) or a site access link (an existing
 * site, for its access e-mail). Port of `request_setup/5`.
 */
export const requestSetup = (input: {
  readonly url: unknown;
  readonly email: unknown;
  readonly locale: unknown;
  readonly ip: string;
}): Effect.Effect<
  LinkRequestResult,
  InvalidInput | RateLimited | QueryError | BatchError,
  | WebsiteDirectory
  | AccessRateLimiter
  | MonitoringSecrets
  | MonitoringAccess
  | Monitoring
  | SecureRandom.SecureRandom
> => requestAccess({ ...input, purpose: "setup" });

/** Asks for a recovery link of a website. Port of `request_recovery/5`. */
export const requestRecoveryLink = (input: {
  readonly url: unknown;
  readonly email: unknown;
  readonly locale: unknown;
  readonly ip: string;
}): Effect.Effect<
  LinkRequestResult,
  InvalidInput | RateLimited | QueryError | BatchError,
  | WebsiteDirectory
  | AccessRateLimiter
  | MonitoringSecrets
  | MonitoringAccess
  | Monitoring
  | SecureRandom.SecureRandom
> => requestAccess({ ...input, purpose: "recovery" });

/** What a link request asks for: a pending setup with its purpose, or the access to a proven site. */
type AccessTarget =
  | { readonly kind: "setup"; readonly purpose: "setup" | "recovery" }
  | { readonly kind: "site"; readonly site: MonitoredSiteRow };

const accessTarget = (
  websiteId: string,
  purpose: "setup" | "recovery",
): Effect.Effect<AccessTarget, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (purpose === "recovery") {
      return { kind: "setup", purpose } as const;
    }
    const site = Option.getOrNull(yield* (yield* Monitoring).getSiteByWebsite(websiteId));
    if (site === null) {
      return { kind: "setup", purpose } as const;
    }
    // A pending site has no current proof. The setup continues as a recovery,
    // so the proof of the visitor activates the site.
    return site.status === "pending"
      ? ({ kind: "setup", purpose: "recovery" } as const)
      : ({ kind: "site", site } as const);
  });

const requestAccess = (input: {
  readonly url: unknown;
  readonly email: unknown;
  readonly locale: unknown;
  readonly ip: string;
  readonly purpose: "setup" | "recovery";
}) =>
  Effect.gen(function* () {
    if (typeof input.url !== "string" || input.url.length > 2048) {
      return yield* new InvalidInput({ field: "url", code: "invalid_url" });
    }
    const address = yield* parseEmail(input.email);
    const website = yield* (yield* WebsiteDirectory).findOrCreate(input.url);
    yield* rateLimit(address.key, website.id, input.ip);
    const locale = normalizeLocale(input.locale);
    const digests = yield* digestsOf(address.key);
    const access = yield* MonitoringAccess;
    const now = yield* Clock.currentTimeMillis;
    const token = yield* issueToken("access");
    const target = yield* accessTarget(website.id, input.purpose);
    if (target.kind === "setup") {
      const { request } = yield* access
        .issueSetupRequest({
          websiteId: website.id,
          email: address.entered,
          emailDigest: digests.write,
          readDigests: digests.read,
          locale,
          purpose: target.purpose,
          setupExpiresAt: now + PENDING_SETUP_LIFETIME_MS,
          tokenDigest: token.digest,
          requestExpiresAt: now + ACCESS_REQUEST_LIFETIME_MS,
        })
        .pipe(
          Effect.catchTag("@isagentready/email-address/InvalidEmailAddress", () =>
            Effect.fail(new InvalidInput({ field: "email", code: "invalid_email" })),
          ),
        );
      return issued(request, token.raw, locale);
    }
    const { site } = target;
    const eligible =
      accessEmailMatches(site, digests.read) || (yield* legacyChannelMatches(site, address.key));
    if (!eligible) {
      return { issuance: null };
    }
    const request = yield* access
      .issueSubjectRequest({
        subject: { kind: "site", id: site.id },
        purpose: "access",
        email: address.entered,
        emailDigest: digests.write,
        tokenDigest: token.digest,
        expiresAt: now + ACCESS_REQUEST_LIFETIME_MS,
      })
      .pipe(
        Effect.catchTags({
          "@isagentready/email-address/InvalidEmailAddress": () =>
            Effect.fail(new InvalidInput({ field: "email", code: "invalid_email" })),
          "@isagentready/db/BatchConflict": () => Effect.succeed(null),
        }),
      );
    return request === null ? { issuance: null } : issued(request, token.raw, site.locale);
  });

/**
 * Checks a workspace sign-in request and its rate limit. The caller then
 * runs `processWorkspaceAccess` after the answer (for example in
 * `waitUntil`), so the answer time does not tell whether an account exists.
 * Port of `request_workspace_access/4`.
 */
export const requestWorkspaceAccess = (input: {
  readonly email: unknown;
  readonly locale: unknown;
  readonly ip: string;
}): Effect.Effect<
  { readonly email: string; readonly locale: Locale },
  InvalidInput | RateLimited,
  AccessRateLimiter | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const address = yield* parseEmail(input.email);
    yield* rateLimit(address.key, "workspace", input.ip);
    return { email: address.entered, locale: normalizeLocale(input.locale) };
  });

/** Issues the workspace link when an account of the address exists. Port of `perform_workspace_access/3`. */
export const processWorkspaceAccess = (input: {
  readonly email: string;
  readonly locale: Locale;
}): Effect.Effect<
  LinkRequestResult,
  InvalidInput | QueryError,
  MonitoringAccess | MonitoringSecrets | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const address = yield* parseEmail(input.email);
    const digests = yield* digestsOf(address.key);
    const account = yield* findAccount(address.key, digests.read);
    if (account === null) {
      return { issuance: null };
    }
    return yield* issueOptionalLink(
      { kind: "account", id: account.id },
      "workspace",
      address,
      input.locale,
    );
  });

/** The account of an e-mail key whose digest is one of `digests`. Port of `Accounts.find_account/2`. */
const findAccount = (
  key: string,
  digests: ReadonlyArray<AccessDigest>,
): Effect.Effect<MonitoringAccountRow | null, QueryError, MonitoringAccess> =>
  Effect.gen(function* () {
    const access = yield* MonitoringAccess;
    for (const digest of digests) {
      const account = yield* access.accountByDigest(digest);
      if (Option.isSome(account) && account.value.email_key === key) {
        return account.value;
      }
    }
    return null;
  });

/** The longest wait between two attempts of a link e-mail. Port of `@delivery_retry_delay_ms`. */
const DELIVERY_RETRY_DELAY_MS = 500;
/** The attempts of a link e-mail. Port of `@delivery_max_attempts`. */
const DELIVERY_ATTEMPTS = 3;
/** The total time of all attempts and their waits. Port of `@delivery_timeout`. */
const DELIVERY_DEADLINE_MS = 15_000;

/**
 * Sends the link e-mail and activates the link. A retryable provider
 * failure tries again (3 attempts, 500 ms and 1 s apart). All attempts
 * together get 15 seconds; then the delivery fails. A link whose
 * e-mail failed stays inactive: nobody can consume it, and retention
 * deletes it. Elixir also revokes it; an inactive link is already unusable.
 * Port of `notify_issuance/4`.
 */
export const deliverAccessEmail = (
  issuance: AccessIssuance,
): Effect.Effect<"sent" | "failed", QueryError, Mailer | MonitoringConfig | MonitoringAccess> =>
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    const email = yield* accessEmail({
      to: issuance.request.email,
      locale: issuance.locale,
      purpose: issuance.request.purpose,
      rawToken: issuance.rawToken,
    });
    const sent = yield* Effect.result(
      mailer.send(email).pipe(
        Effect.retry({
          while: (error: MailFailed) => isRetryableMail(error),
          times: DELIVERY_ATTEMPTS - 1,
          schedule: Schedule.exponential(`${DELIVERY_RETRY_DELAY_MS} millis`),
        }),
        Effect.timeout(DELIVERY_DEADLINE_MS),
      ),
    );
    if (sent._tag === "Failure") {
      return "failed" as const;
    }
    const activated = yield* (yield* MonitoringAccess).activateRequest(issuance.request.id);
    return activated ? ("sent" as const) : ("failed" as const);
  });

/** Sends the security notice to a previous access address. Port of `deliver_security_notice/2`. */
export const deliverSecurityNotice = (notice: {
  readonly to: string;
  readonly locale: Locale;
}): Effect.Effect<void, never, Mailer | MonitoringConfig> =>
  Effect.gen(function* () {
    const email = yield* accessEmailChanged(notice);
    yield* Effect.ignore((yield* Mailer).send(email));
  });

// ── Consume a link ─────────────────────────────────────────────────────

/**
 * The page of a consumed link. A site link of an address with an account
 * leads to the site and starts an account session, as in Elixir
 * (`consume_destination/6` returns the site and the account).
 */
export type Destination =
  | { readonly kind: "pending_setup"; readonly id: string }
  | { readonly kind: "site"; readonly id: string }
  | { readonly kind: "account"; readonly id: string };

/** The answer of `consumeRequest`. */
export interface ConsumedLink {
  readonly sessionToken: string;
  readonly destination: Destination;
  readonly locale: Locale;
  /** A security notice for the previous access address after a change of e-mail. */
  readonly securityNotice: { readonly to: string; readonly locale: Locale } | null;
}

const isRequestValid = (request: MonitoringAccessRequestRow, now: number): boolean =>
  request.activated_at !== null &&
  request.consumed_at === null &&
  request.revoked_at === null &&
  request.expires_at > now;

/**
 * Consumes a link once and starts the session of its destination. Every
 * failure is `invalid_or_expired`. Port of `consume_request/2`.
 */
export const consumeRequest = (input: {
  readonly token: unknown;
  readonly locale: unknown;
}): Effect.Effect<
  ConsumedLink,
  AccessDenied | QueryError,
  | MonitoringAccess
  | MonitoringAccessFlows
  | Monitoring
  | MonitoringSecrets
  | SecureRandom.SecureRandom
  | SecurityReporter
> =>
  Effect.gen(function* () {
    const invalid = denied("invalid_or_expired");
    const digest = yield* presentedTokenDigest("access", input.token);
    const access = yield* MonitoringAccess;
    const request = Option.isNone(digest)
      ? Option.none()
      : yield* access.requestByToken(digest.value);
    const now = yield* Clock.currentTimeMillis;
    if (Option.isNone(request) || !isRequestValid(request.value, now)) {
      return yield* invalid;
    }
    const row = request.value;
    const digests = yield* digestsOf(row.email_key);
    const plan = yield* consumePlan(row, digests.read, normalizeLocale(input.locale));
    if (plan === null) {
      return yield* invalid;
    }
    const browser = yield* newBrowserSession;
    const consumed = yield* Effect.result(
      (yield* MonitoringAccessFlows).consume({
        requestId: row.id,
        email: row.email,
        emailDigest: digests.write,
        digests: digests.read,
        session: browser.session,
        clause: plan.clause,
      }),
    );
    if (consumed._tag === "Failure") {
      yield* reportMembershipConflict(plan.clause);
      return yield* invalid;
    }
    return {
      sessionToken: browser.rawToken,
      destination: plan.destination,
      locale: plan.locale,
      securityNotice: plan.securityNotice,
    };
  });

interface ConsumePlan {
  readonly clause: ConsumeClause;
  readonly destination: Destination;
  readonly locale: Locale;
  readonly securityNotice: { readonly to: string; readonly locale: Locale } | null;
}

type PlanEffect = Effect.Effect<
  ConsumePlan | null,
  QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets | SecureRandom.SecureRandom
>;

const plan = (
  clause: ConsumeClause,
  destination: Destination,
  locale: Locale,
  securityNotice: ConsumePlan["securityNotice"] = null,
): ConsumePlan => ({ clause, destination, locale, securityNotice });

/** The plan of an account request. The batch checks the account e-mail and digest. */
const accountPlan = (
  request: MonitoringAccessRequestRow,
  accountId: string,
  requestedLocale: Locale,
): PlanEffect =>
  Effect.gen(function* () {
    if (request.purpose === "workspace") {
      return plan(
        { kind: "workspace", accountId },
        { kind: "account", id: accountId },
        requestedLocale,
      );
    }
    if (
      request.purpose !== "reauth" ||
      request.selected_site_id === null ||
      request.source_session_id === null
    ) {
      return null;
    }
    // Port of `destination_locale/2`: the destination of an account reauthentication is the site.
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(request.selected_site_id));
    return site === null
      ? null
      : plan(
          {
            kind: "account_reauth",
            accountId,
            siteId: site.id,
            sourceSessionId: request.source_session_id,
          },
          { kind: "site", id: site.id },
          site.locale,
        );
  });

/** The plan of a pending setup request. */
const setupPlan = (setupId: string): PlanEffect =>
  Effect.gen(function* () {
    const setup = Option.getOrNull(yield* (yield* MonitoringAccess).pendingSetup(setupId));
    return setup === null
      ? null
      : plan(
          { kind: "pending_setup", setup },
          { kind: "pending_setup", id: setup.id },
          setup.locale,
        );
  });

/** The plan of a change of the access e-mail, or `null` when the site already has the address. */
const changeEmailPlan = (
  request: MonitoringAccessRequestRow,
  site: MonitoredSiteRow,
  digests: ReadonlyArray<AccessDigest>,
): PlanEffect =>
  Effect.gen(function* () {
    if (site.access_email_key === request.email_key) {
      return null;
    }
    const random = yield* SecureRandom.SecureRandom;
    const event = yield* accessEmailChangedEvent(request.id, request.email);
    // An account of the new address keeps its id; otherwise the batch creates one.
    const existing = yield* findAccount(request.email_key, digests);
    const accountId = existing?.id ?? (yield* random.uuidV4());
    const notice =
      site.access_email === null ? null : { to: site.access_email, locale: site.locale };
    // Nobody gets the next token. A recovery sends one to the new address. The
    // first access e-mail has no former holder, so the token stays.
    const managementDigest =
      site.access_email === null ? null : (yield* issueToken("management")).digest;
    return plan(
      {
        kind: "change_email",
        site,
        proof: yield* siteProof((yield* MonitoringSecrets).challengeKey, site),
        managementDigest,
        accountId,
        membershipId: yield* random.uuidV4(),
        channel: { id: yield* random.uuidV4(), requestId: yield* random.uuidV4() },
        event,
      },
      { kind: "site", id: site.id },
      site.locale,
      notice,
    );
  });

/** The plan of a site access: a digest match or a legacy channel, and an account of the address. */
const siteAccessPlan = (
  request: MonitoringAccessRequestRow,
  site: MonitoredSiteRow,
  digests: ReadonlyArray<AccessDigest>,
): PlanEffect =>
  Effect.gen(function* () {
    const random = yield* SecureRandom.SecureRandom;
    const legacy =
      !accessEmailMatches(site, digests) && (yield* legacyChannelMatches(site, request.email_key));
    const account = yield* findAccount(request.email_key, digests);
    const legacyEvent = legacy
      ? { event: yield* accessEmailChangedEvent(request.id, request.email) }
      : null;
    const linked =
      account === null ? null : { id: account.id, membershipId: yield* random.uuidV4() };
    return plan(
      { kind: "site_access", siteId: site.id, legacy: legacyEvent, account: linked },
      { kind: "site", id: site.id },
      site.locale,
    );
  });

/** The plan of a site request. */
const sitePlan = (
  request: MonitoringAccessRequestRow,
  siteId: string,
  digests: ReadonlyArray<AccessDigest>,
): PlanEffect =>
  Effect.gen(function* () {
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(siteId));
    if (site === null) {
      return null;
    }
    if (request.purpose === "reauth") {
      return plan(
        { kind: "site_reauth", siteId: site.id },
        { kind: "site", id: site.id },
        site.locale,
      );
    }
    return request.purpose === "change_email"
      ? yield* changeEmailPlan(request, site, digests)
      : yield* siteAccessPlan(request, site, digests);
  });

/** The clause of a request and its subject. Port of the clauses of `consume_destination/6`. */
const consumePlan = (
  request: MonitoringAccessRequestRow,
  digests: ReadonlyArray<AccessDigest>,
  requestedLocale: Locale,
): PlanEffect => {
  if (request.account_id !== null) {
    return accountPlan(request, request.account_id, requestedLocale);
  }
  if (request.pending_setup_id !== null) {
    return setupPlan(request.pending_setup_id);
  }
  return request.monitored_site_id === null
    ? Effect.succeed(null)
    : sitePlan(request, request.monitored_site_id, digests);
};

/** Reports a membership conflict of a site access. Port of `report_membership_conflict/3`. */
const reportMembershipConflict = (
  clause: ConsumeClause,
): Effect.Effect<void, QueryError, MonitoringAccess | SecurityReporter> =>
  Effect.gen(function* () {
    if (clause.kind !== "site_access" || clause.account === null) {
      return;
    }
    const owner = yield* (yield* MonitoringAccess).membershipOfSite(clause.siteId);
    if (Option.isSome(owner) && owner.value.account_id !== clause.account.id) {
      yield* (yield* SecurityReporter).membershipConflict({
        accountId: clause.account.id,
        siteId: clause.siteId,
      });
    }
  });

// ── Sessions ───────────────────────────────────────────────────────────

/** What a session may do. Port of the capabilities of `authorize_session/2`. */
export type SessionAccess =
  | {
      readonly capability: "setup";
      readonly session: MonitoringBrowserSessionRow;
      readonly pendingSetup: MonitoringPendingSetupRow;
    }
  | {
      readonly capability: "workspace";
      readonly session: MonitoringBrowserSessionRow;
      readonly accountId: string;
      readonly sites: ReadonlyArray<MonitoredSiteRow>;
    }
  | {
      readonly capability: "manage" | "reverify";
      readonly session: MonitoringBrowserSessionRow;
      readonly site: MonitoredSiteRow;
    };

/** The session after the hourly touch, or `null` when it ended. Port of `touch_session/2`. */
const touched = (
  session: MonitoringBrowserSessionRow,
  now: number,
): Effect.Effect<MonitoringBrowserSessionRow | null, QueryError, MonitoringAccess> =>
  Effect.gen(function* () {
    if (!isSessionActive(session, now)) {
      return null;
    }
    if (!isTouchDue(session, now)) {
      return session;
    }
    const access = yield* MonitoringAccess;
    return Option.getOrNull(
      yield* access.touchSession(session.id, touchedIdleExpiry(session, now)),
    );
  });

const setupAccess = (
  session: MonitoringBrowserSessionRow,
  setupId: string,
  now: number,
): Effect.Effect<SessionAccess, NotFound | QueryError, MonitoringAccess> =>
  Effect.gen(function* () {
    const setup = Option.getOrNull(yield* (yield* MonitoringAccess).pendingSetup(setupId));
    return setup !== null && isPendingSetupOpen(setup, now)
      ? { capability: "setup", session, pendingSetup: setup }
      : yield* new NotFound();
  });

const siteAccess = (
  session: MonitoringBrowserSessionRow,
  siteId: string,
  now: number,
): Effect.Effect<SessionAccess, NotFound | QueryError, Monitoring> =>
  Effect.gen(function* () {
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(siteId));
    return site === null
      ? yield* new NotFound()
      : { capability: hasCurrentOwnership(site, now) ? "manage" : "reverify", session, site };
  });

const sessionAccess = (
  session: MonitoringBrowserSessionRow,
  now: number,
): Effect.Effect<SessionAccess, NotFound | QueryError, MonitoringAccess | Monitoring> =>
  Effect.gen(function* () {
    const current = yield* touched(session, now);
    if (current === null) {
      return yield* new NotFound();
    }
    if (current.pending_setup_id !== null) {
      return yield* setupAccess(current, current.pending_setup_id, now);
    }
    if (current.account_id !== null) {
      const sites = yield* (yield* MonitoringAccess).sitesOfAccount(current.account_id);
      return { capability: "workspace", session: current, accountId: current.account_id, sites };
    }
    return current.monitored_site_id === null
      ? yield* new NotFound()
      : yield* siteAccess(current, current.monitored_site_id, now);
  });

/** The access of a session cookie. Every failure is `NotFound`. Port of `authorize_session/2`. */
export const authorizeSession = (
  token: unknown,
): Effect.Effect<SessionAccess, NotFound | QueryError, MonitoringAccess | Monitoring> =>
  Effect.gen(function* () {
    const digest = yield* presentedTokenDigest("session", token);
    const session = Option.isNone(digest)
      ? Option.none()
      : yield* (yield* MonitoringAccess).sessionByToken(digest.value);
    if (Option.isNone(session)) {
      return yield* new NotFound();
    }
    return yield* sessionAccess(session.value, yield* Clock.currentTimeMillis);
  });

/** The access of a session id that a page keeps. Port of `authorize_session_id/2`. */
export const authorizeSessionId = (
  sessionId: unknown,
): Effect.Effect<SessionAccess, NotFound | QueryError, MonitoringAccess | Monitoring> =>
  Effect.gen(function* () {
    if (!isUuid(sessionId)) {
      return yield* new NotFound();
    }
    const session = yield* (yield* MonitoringAccess).session(sessionId);
    if (Option.isNone(session)) {
      return yield* new NotFound();
    }
    return yield* sessionAccess(session.value, yield* Clock.currentTimeMillis);
  });

/** Ends a session. The answer is the same for an unknown token. Port of `revoke_session/2`. */
export const revokeSession = (token: unknown): Effect.Effect<void, QueryError, MonitoringAccess> =>
  Effect.gen(function* () {
    const digest = yield* presentedTokenDigest("session", token);
    if (Option.isNone(digest)) {
      return;
    }
    const access = yield* MonitoringAccess;
    const session = yield* access.sessionByToken(digest.value);
    if (Option.isSome(session)) {
      yield* access.revokeSession(session.value.id);
    }
  });

/** Cancels the pending setup of a setup session. Port of `cancel_pending_setup/1`. */
export const cancelPendingSetup = (
  sessionId: string,
): Effect.Effect<void, AccessDenied | QueryError, MonitoringAccess | MonitoringAccessFlows> =>
  Effect.gen(function* () {
    const access = yield* MonitoringAccess;
    const session = Option.getOrNull(yield* access.session(sessionId));
    const setup =
      session?.pending_setup_id == null
        ? null
        : Option.getOrNull(yield* access.pendingSetup(session.pending_setup_id));
    if (setup === null) {
      return yield* denied("not_authorized");
    }
    yield* (yield* MonitoringAccessFlows)
      .cancelPendingSetup({ sessionId, setup })
      .pipe(Effect.mapError(() => denied("not_authorized")));
  });

// ── Site actors ────────────────────────────────────────────────────────

/**
 * The actor of a browser session on a site, for the site actions of
 * `Sites.ts` and `Channels.ts`. A site session acts only on its own site;
 * an account session acts on a site that it owns, which the authorization
 * statement checks in the batch of the action. Port of
 * `lock_route_site_then_session/2`.
 */
/** The access e-mail of a site and its key, or `null`. */
const accessAddress = (
  site: MonitoredSiteRow,
): { readonly email: string; readonly key: string } | null =>
  site.access_email === null || site.access_email_key === null
    ? null
    : { email: site.access_email, key: site.access_email_key };

/** True when a live session may route to the site (not a setup session, not another site). */
const routesToSite = (
  session: MonitoringBrowserSessionRow,
  site: MonitoredSiteRow,
  now: number,
): boolean =>
  isSessionActive(session, now) &&
  session.pending_setup_id === null &&
  (session.monitored_site_id === null || session.monitored_site_id === site.id);

/** Port of `lock_route_membership/2`: an account session needs the owner membership. */
const ownsAsAccount = (
  session: MonitoringBrowserSessionRow,
  siteId: string,
): Effect.Effect<boolean, QueryError, MonitoringAccess> =>
  Effect.gen(function* () {
    if (session.account_id === null) {
      return true;
    }
    const owner = yield* (yield* MonitoringAccess).membershipOfSite(siteId);
    return Option.exists(
      owner,
      (row) => row.account_id === session.account_id && row.role === "owner",
    );
  });

export const sessionActor = (input: {
  readonly sessionId: string;
  readonly siteId: string;
}): Effect.Effect<
  { readonly actor: SiteActor; readonly site: MonitoredSiteRow },
  AccessDenied | QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const session = Option.getOrNull(yield* (yield* MonitoringAccess).session(input.sessionId));
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(input.siteId));
    const now = yield* Clock.currentTimeMillis;
    const address = site === null ? null : accessAddress(site);
    if (
      session === null ||
      site === null ||
      address === null ||
      !routesToSite(session, site, now)
    ) {
      return yield* denied("not_authorized");
    }
    const { email: accessEmail, key: accessKey } = address;
    const digests = yield* digestsOf(accessKey);
    const sameAddress = digestIn(
      { keyId: session.email_digest_key_id, digest: session.email_digest },
      digests.read,
    );
    if (!sameAddress || !(yield* ownsAsAccount(session, site.id))) {
      return yield* denied("not_authorized");
    }
    return {
      site,
      actor: {
        kind: "browser_session",
        sessionId: session.id,
        authority: { siteId: site.id, accessEmail, digests: digests.read },
      },
    };
  });

/**
 * Checks that a session may ask for an ownership recheck of a site (owner
 * only, no fresh sign-in). The caller then sends the recheck queue message.
 * Port of `request_owned_recheck/2`.
 */
export const requestOwnedRecheck = (input: {
  readonly sessionId: string;
  readonly siteId: string;
}): Effect.Effect<
  { readonly siteId: string },
  AccessDenied | QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const { site } = yield* sessionActor(input);
    return { siteId: site.id };
  });

// ── Proof selection ────────────────────────────────────────────────────

/** The instructions of a selected proof. Port of `Ownership.proof_instructions/3`. */
export interface ProofInstructions {
  readonly method: "file" | "dns";
  readonly challenge: string;
  readonly proofUrl: string | null;
  readonly recordName: string | null;
  readonly expiresAt: number | null;
}

const instructions = (
  method: "file" | "dns",
  challenge: string,
  domain: string,
  expiresAt: number | null,
): ProofInstructions => ({
  method,
  challenge,
  proofUrl: method === "file" ? proofUrl(domain) : null,
  recordName: method === "dns" ? (recordName(domain) ?? null) : null,
  expiresAt,
});

const isMethod = (value: unknown): value is "file" | "dns" => value === "file" || value === "dns";

/**
 * Selects the proof method of a pending setup; the same method keeps its
 * challenge. Port of `select_proof_method/3`.
 */
/** The checks of a proof selection. Port of `authorize_proof_selection_session/2` and `authorize_pending_proof_selection/2`. */
const proofSelectionDenial = (
  session: MonitoringBrowserSessionRow,
  setup: MonitoringPendingSetupRow,
  now: number,
): AccessDenied["reason"] | null =>
  firstDenial([
    [session.revoked_at !== null, "not_authorized"],
    [!isSessionActive(session, now), "expired"],
    [setup.purpose !== "setup" && setup.purpose !== "recovery", "not_authorized"],
    [setup.cancelled_at !== null || setup.consumed_at !== null, "expired"],
    [setup.state !== "email_confirmed" && setup.state !== "proof_pending", "not_authorized"],
    [setup.expires_at <= now, "expired"],
  ]);

/** The session, the setup and the website of a setup session. */
const setupRoute = (
  sessionId: string,
): Effect.Effect<
  {
    readonly session: MonitoringBrowserSessionRow;
    readonly setup: MonitoringPendingSetupRow;
    readonly domain: string;
  } | null,
  QueryError,
  MonitoringAccess | Scanning
> =>
  Effect.gen(function* () {
    const access = yield* MonitoringAccess;
    const session = Option.getOrNull(yield* access.session(sessionId));
    if (session?.pending_setup_id == null) {
      return null;
    }
    const setup = Option.getOrNull(yield* access.pendingSetup(session.pending_setup_id));
    const website =
      setup === null
        ? null
        : Option.getOrNull(yield* (yield* Scanning).getWebsite(setup.website_id));
    return setup === null || website === null ? null : { session, setup, domain: website.domain };
  });

export const selectProofMethod = (input: {
  readonly sessionId: string;
  readonly method: unknown;
}): Effect.Effect<
  { readonly setup: MonitoringPendingSetupRow; readonly instructions: ProofInstructions },
  AccessDenied | QueryError,
  MonitoringAccess | MonitoringSecrets | Scanning
> =>
  Effect.gen(function* () {
    const route = yield* setupRoute(input.sessionId);
    const method = input.method;
    if (!isMethod(method) || route === null) {
      return yield* denied("not_authorized");
    }
    const { session, setup, domain } = route;
    const now = yield* Clock.currentTimeMillis;
    const denial =
      proofSelectionDenial(session, setup, now) ??
      (method === "dns" && recordName(domain) === undefined ? "not_authorized" : null);
    if (denial !== null) {
      return yield* denied(denial);
    }
    const access = yield* MonitoringAccess;
    const website = { domain };
    const selected =
      setup.proof_method === method && setup.state === "proof_pending"
        ? setup
        : yield* access
            .selectProofMethod({
              sessionId: session.id,
              setupId: setup.id,
              expectedProofVersion: setup.proof_version,
              method,
              challengeExpiresAt: now + PROOF_CHALLENGE_LIFETIME_MS,
            })
            .pipe(Effect.mapError(() => denied("not_authorized")));
    const secrets = yield* MonitoringSecrets;
    const challenge = yield* deriveChallenge(secrets.challengeKey, {
      kind: "pending_setup",
      id: selected.id,
      version: selected.proof_version,
    });
    return {
      setup: selected,
      instructions: instructions(method, challenge, website.domain, selected.challenge_expires_at),
    };
  });

/**
 * Starts a new proof for a site whose ownership is not current: the same
 * method keeps an unexpired challenge, otherwise the token version moves on
 * and a new challenge starts. Port of `select_site_proof_method/3`.
 */
/** True when the site keeps its unexpired challenge of the same method. Port of `select_or_rotate_site_proof/4`. */
const keepsSiteProof = (site: MonitoredSiteRow, method: "file" | "dns", now: number): boolean =>
  site.ownership_method === method &&
  (site.ownership_challenge ?? "") !== "" &&
  (site.challenge_expires_at ?? now) > now;

/** The site, its domain and the proof method of a site proof selection, or `null`. */
const siteProofRoute = (
  siteId: string,
  method: unknown,
  now: number,
): Effect.Effect<
  {
    readonly site: MonitoredSiteRow;
    readonly domain: string;
    readonly method: "file" | "dns";
  } | null,
  QueryError,
  Monitoring | Scanning
> =>
  Effect.gen(function* () {
    const site = Option.getOrNull(yield* (yield* Monitoring).getSite(siteId));
    const website =
      site === null ? null : Option.getOrNull(yield* (yield* Scanning).getWebsite(site.website_id));
    const usable =
      isMethod(method) &&
      site !== null &&
      website !== null &&
      !hasCurrentOwnership(site, now) &&
      (method === "file" || recordName(website.domain) !== undefined);
    return usable ? { site, domain: website.domain, method } : null;
  });

export const selectSiteProofMethod = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly method: unknown;
}): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly instructions: ProofInstructions },
  AccessDenied | QueryError,
  Monitoring | MonitoringAccess | MonitoringSecrets | Scanning
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId).pipe(
      Effect.mapError(() => denied("not_authorized")),
    );
    const now = yield* Clock.currentTimeMillis;
    const route = yield* siteProofRoute(input.siteId, input.method, now);
    if (route === null) {
      return yield* denied("not_authorized");
    }
    const { site, method } = route;
    const version = site.ownership_token_version + 1;
    const challenge = yield* deriveChallenge((yield* MonitoringSecrets).challengeKey, {
      kind: "site",
      id: site.id,
      version,
    });
    const rotated = keepsSiteProof(site, method, now)
      ? site
      : yield* (yield* Monitoring)
          .changeSite(
            site,
            {
              ownership_method: method,
              ownership_challenge: challenge,
              ownership_token_version: version,
              challenge_expires_at: now + PROOF_CHALLENGE_LIFETIME_MS,
            },
            [],
            yield* authorizationStatements(input.actor, "owner", now),
          )
          .pipe(Effect.mapError(() => denied("not_authorized")));
    return {
      site: rotated,
      instructions: instructions(
        method,
        rotated.ownership_challenge ?? "",
        route.domain,
        rotated.challenge_expires_at,
      ),
    };
  });

// ── Reauthentication, change of e-mail, workspace, legacy migration ────

/**
 * Sends a reauthentication link to the access e-mail, or a confirmation
 * link to a new access e-mail (fresh sign-in needed). Port of
 * `request_reauthentication/4` and `request_email_change/5`.
 */
/** The subject of a sensitive link: the account for an account reauthentication, else the site. */
const sensitiveSubject = (
  session: MonitoringBrowserSessionRow,
  site: MonitoredSiteRow,
  purpose: "reauth" | "change_email",
): Pick<RequestInput, "subject" | "sourceSessionId" | "selectedSiteId"> =>
  purpose === "reauth" && session.account_id !== null
    ? {
        subject: { kind: "account", id: session.account_id },
        sourceSessionId: session.id,
        selectedSiteId: site.id,
      }
    : { subject: { kind: "site", id: site.id }, sourceSessionId: null, selectedSiteId: null };

/** The address of a sensitive link: another address for a change, else the present address. */
const linkAddress = (
  requested: EmailAddress | null,
  site: MonitoredSiteRow,
): Effect.Effect<EmailAddress, InvalidInput> => {
  if (requested === null) {
    return parseEmail(site.access_email);
  }
  return requested.key === site.access_email_key
    ? Effect.fail(new InvalidInput({ field: "email", code: "unchanged" }))
    : Effect.succeed(requested);
};

export const requestSensitiveLink = (input: {
  readonly sessionId: string;
  readonly siteId: string;
  readonly purpose: "reauth" | "change_email";
  readonly email?: unknown;
  readonly locale: unknown;
  readonly ip: string;
}): Effect.Effect<
  LinkRequestResult,
  AccessDenied | InvalidInput | RateLimited | NotFound | QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets | AccessRateLimiter | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const changeEmail = input.purpose === "change_email";
    const requested = changeEmail ? yield* parseEmail(input.email) : null;
    const { site, actor } = yield* Effect.mapError(sessionActor(input), () => new NotFound());
    const access = yield* MonitoringAccess;
    const session = Option.getOrNull(yield* access.session(input.sessionId));
    const now = yield* Clock.currentTimeMillis;
    if (session === null || actor.kind !== "browser_session") {
      return yield* new NotFound();
    }
    if (changeEmail && !isSessionFresh(session, now)) {
      return yield* denied("reauthentication_required");
    }
    const address = yield* linkAddress(requested, site);
    yield* rateLimit(address.key, site.website_id, input.ip);
    const digests = yield* digestsOf(address.key);
    const token = yield* issueToken("access");
    const request = yield* access
      .issueSubjectRequest({
        ...sensitiveSubject(session, site, input.purpose),
        purpose: input.purpose,
        email: address.entered,
        emailDigest: digests.write,
        tokenDigest: token.digest,
        expiresAt: now + ACCESS_REQUEST_LIFETIME_MS,
        session: {
          id: session.id,
          freshSince: changeEmail ? freshSince(now) : undefined,
          authority: actor.authority,
        },
      })
      .pipe(Effect.mapError(() => new NotFound()));
    return issued(request, token.raw, normalizeLocale(input.locale));
  });

/**
 * Moves a fresh site session to the workspace of the access e-mail: the
 * account gets the site when no other account owns it, the site sessions
 * end, and an account session starts. Port of `save_site_to_workspace/2`.
 */
/** Reports a conflict when another account owns the site. Port of `rollback_membership_conflict/2`. */
const reportWorkspaceConflict = (
  existing: MonitoringAccountRow | null,
  siteId: string,
): Effect.Effect<void, QueryError, MonitoringAccess | SecurityReporter> =>
  Effect.gen(function* () {
    if (existing === null) {
      return;
    }
    const owner = yield* (yield* MonitoringAccess).membershipOfSite(siteId);
    if (Option.exists(owner, (row) => row.account_id !== existing.id)) {
      yield* (yield* SecurityReporter).membershipConflict({ accountId: existing.id, siteId });
    }
  });

/** The fresh site session and its site for a workspace save, or `null`. */
const workspaceRoute = (
  sessionId: string,
  now: number,
): Effect.Effect<
  {
    readonly site: MonitoredSiteRow;
    readonly actor: SiteActor & { readonly kind: "browser_session" };
    readonly key: string;
    readonly email: string;
  } | null,
  QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets
> =>
  Effect.gen(function* () {
    const session = Option.getOrNull(yield* (yield* MonitoringAccess).session(sessionId));
    if (session?.monitored_site_id == null || !isSessionFresh(session, now)) {
      return null;
    }
    const routed = yield* Effect.option(
      sessionActor({ sessionId, siteId: session.monitored_site_id }),
    );
    if (Option.isNone(routed) || routed.value.actor.kind !== "browser_session") {
      return null;
    }
    const { site, actor } = routed.value;
    const key = site.access_email_key;
    const email = site.access_email;
    return key === null || email === null || !hasCurrentOwnership(site, now)
      ? null
      : { site, actor, key, email };
  });

export const saveSiteToWorkspace = (
  sessionId: string,
): Effect.Effect<
  { readonly accountId: string; readonly sessionToken: string },
  AccessDenied | QueryError,
  | MonitoringAccess
  | MonitoringAccessFlows
  | Monitoring
  | MonitoringSecrets
  | SecureRandom.SecureRandom
  | SecurityReporter
> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const route = yield* workspaceRoute(sessionId, now);
    if (route === null) {
      return yield* denied("not_authorized");
    }
    const digests = yield* digestsOf(route.key);
    const random = yield* SecureRandom.SecureRandom;
    const browser = yield* newBrowserSession;
    const existing = yield* findAccount(route.key, digests.read);
    const accountId = existing?.id ?? (yield* random.uuidV4());
    const saved = yield* Effect.result(
      (yield* MonitoringAccessFlows).saveSiteToWorkspace({
        sessionId,
        freshSince: freshSince(now),
        authority: route.actor.authority,
        email: route.email,
        emailDigest: digests.write,
        accountId,
        membershipId: yield* random.uuidV4(),
        session: browser.session,
      }),
    );
    if (saved._tag === "Failure") {
      yield* reportWorkspaceConflict(existing, route.site.id);
      return yield* denied("not_authorized");
    }
    return { accountId, sessionToken: browser.rawToken };
  });

/**
 * Sends a confirmation link for an access e-mail to the holder of a current
 * management token. An unknown site or a wrong token gets the same answer
 * and no e-mail. The present access e-mail gets a sign-in link, which changes
 * nothing on the site. Port of `request_legacy_migration/6`.
 */
export const requestLegacyMigration = (input: {
  /** The answer of `authorizeManagementToken`, or `null` when it failed. */
  readonly authorized: { readonly site: MonitoredSiteRow; readonly actor: SiteActor } | null;
  readonly email: unknown;
  readonly locale: unknown;
  readonly ip: string;
}): Effect.Effect<
  LinkRequestResult,
  InvalidInput | RateLimited | QueryError,
  MonitoringAccess | Monitoring | MonitoringSecrets | AccessRateLimiter | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const address = yield* parseEmail(input.email);
    if (input.authorized === null) {
      return { issuance: null };
    }
    const { site, actor } = input.authorized;
    yield* rateLimit(address.key, site.website_id, input.ip);
    // The batch checks the token and the current ownership again, so a token
    // that a recovery replaced after the read gets no link.
    const now = yield* Clock.currentTimeMillis;
    return yield* issueOptionalLink(
      { kind: "site", id: site.id },
      address.key === site.access_email_key ? "access" : "change_email",
      address,
      normalizeLocale(input.locale),
      yield* authorizationStatements(actor, "manage", now),
    );
  });
