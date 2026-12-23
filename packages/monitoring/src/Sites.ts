/**
 * The actions on a monitored site: the API claim, the management token,
 * owner updates, the first schedule, deletion, policy versions and the run
 * history. Port of the site functions of `Isagentready.Monitoring` and
 * `Isagentready.Monitoring.Auth`.
 *
 * Every action that writes takes a `SiteActor` and puts its authorization
 * in the batch of the write (`Actors.ts`).
 */
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { Monitoring, type SiteChanges } from "@isagentready/db/Monitoring";
import type { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type { SiteEvent } from "@isagentready/db/MonitoringAccessFlows";
import type {
  MonitoredSiteRow,
  MonitoringPolicyRow,
  MonitoringRunRow,
} from "@isagentready/db/Rows";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { actorTarget, authorizationStatements, type SiteActor } from "./Actors.ts";
import { constantTimeEqual } from "./Crypto.ts";
import { InvalidInput, NotFound, orNotFound, StateConflict } from "./Errors.ts";
import { baselineUpdatedEvent, opaqueKey } from "./EventData.ts";
import { deriveChallenge, proofUrl } from "./Ownership.ts";
import { decodePolicyParams, type PolicyProblem, validatePolicy } from "./PolicyInput.ts";
import { loadScanEvidence } from "./ScanEvidence.ts";
import { activationNextRunAt, isSchedule, updatedNextRunAt } from "./Schedule.ts";
import { MonitoringSecrets } from "./Secrets.ts";
import { WebsiteDirectory } from "./Services.ts";
import { issueToken, presentedTokenDigest } from "./Tokens.ts";

/** A pending claim stays open this long. Port of `@claim_lifetime_seconds`. */
export const CLAIM_LIFETIME_MS = 86_400_000;

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** True for a UUID text. Port of `Ecto.UUID.cast/1` as a guard. */
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** True when a verified or paused site has an ownership that has not expired. Port of `current_ownership?/2`. */
export const hasCurrentOwnership = (
  site: Pick<MonitoredSiteRow, "status" | "ownership_expires_at">,
  now: number,
): boolean =>
  (site.status === "verified" || site.status === "paused") &&
  site.ownership_expires_at !== null &&
  site.ownership_expires_at > now;

/** The fixed digest that a missing site compares against, so both paths do the same work. */
const DUMMY_DIGEST = new Uint8Array(32);

/**
 * The site of a management token, or `NotFound` for every failure (unknown
 * site, malformed token, wrong token, no current ownership with `current`).
 * The comparison runs in constant time. Port of `Auth.authorize/2` and
 * `Auth.authorize_current/3`.
 */
export const authorizeManagementToken = (input: {
  readonly siteId: unknown;
  readonly token: unknown;
  readonly requirement: "any" | "current";
}): Effect.Effect<
  { readonly site: MonitoredSiteRow; readonly actor: SiteActor },
  NotFound | QueryError,
  Monitoring
> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const digest = yield* presentedTokenDigest("management", input.token);
    const site = isUuid(input.siteId) ? yield* monitoring.getSite(input.siteId) : Option.none();
    const expected = Option.match(site, {
      onNone: () => DUMMY_DIGEST,
      onSome: (row) => row.management_token_digest,
    });
    const candidate = Option.getOrElse(digest, () => DUMMY_DIGEST);
    const now = yield* Clock.currentTimeMillis;
    if (
      !constantTimeEqual(expected, candidate) ||
      Option.isNone(digest) ||
      Option.isNone(site) ||
      (input.requirement === "current" && !hasCurrentOwnership(site.value, now))
    ) {
      return yield* new NotFound();
    }
    return {
      site: site.value,
      actor: { kind: "management_token", siteId: site.value.id, tokenDigest: candidate },
    };
  });

// ── Claim ──────────────────────────────────────────────────────────────

/** The answer to a claim. The management token appears here once and is never stored. */
export interface Claim {
  readonly site: MonitoredSiteRow;
  readonly domain: string;
  readonly managementToken: string;
  readonly proofUrl: string;
  readonly challenge: string;
}

const isLocale = (value: unknown): value is "en" | "nl" => value === "en" || value === "nl";

/**
 * Creates a pending claim of a website, or replaces a pending claim whose
 * challenge expired. Port of `create_claim/3`.
 */
export const createClaim = (input: {
  readonly url: unknown;
  readonly locale: unknown;
}): Effect.Effect<
  Claim,
  InvalidInput | StateConflict | QueryError,
  Monitoring | WebsiteDirectory | MonitoringSecrets | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    if (!isLocale(input.locale)) {
      return yield* new InvalidInput({ field: "locale", code: "invalid_locale" });
    }
    if (typeof input.url !== "string" || input.url.length > 2048) {
      return yield* new InvalidInput({ field: "url", code: "invalid_url" });
    }
    const website = yield* (yield* WebsiteDirectory).findOrCreate(input.url);
    const monitoring = yield* Monitoring;
    const token = yield* issueToken("management");
    const now = yield* Clock.currentTimeMillis;
    const claimed = yield* monitoring.claimSite({
      websiteId: website.id,
      locale: input.locale,
      tokenDigest: token.digest,
      challengeExpiresAt: now + CLAIM_LIFETIME_MS,
    });
    if (Option.isNone(claimed)) {
      const existing = yield* monitoring.getSiteByWebsite(website.id);
      const pending = Option.exists(
        existing,
        (site) =>
          site.status === "pending" &&
          (site.challenge_expires_at === null || site.challenge_expires_at > now),
      );
      return yield* new StateConflict({
        reason: pending ? "claim_pending" : "domain_already_monitored",
      });
    }
    const secrets = yield* MonitoringSecrets;
    return {
      site: claimed.value,
      domain: website.domain,
      managementToken: token.raw,
      proofUrl: proofUrl(website.domain),
      challenge: yield* deriveChallenge(secrets.challengeKey, {
        kind: "site",
        id: claimed.value.id,
        version: claimed.value.ownership_token_version,
      }),
    };
  });

// ── Owner update ───────────────────────────────────────────────────────

const UpdateParams = Schema.Struct({
  locale: Schema.optional(Schema.Unknown),
  schedule: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(16)))),
  status: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(16)))),
});

const isManagedStatus = (status: string): boolean => status === "verified" || status === "paused";

/** The status part of `validate_owner_update/3`. */
const statusChangeAllowed = (site: MonitoredSiteRow, status: string | null): boolean =>
  status === null || (isManagedStatus(status) && isManagedStatus(site.status));

/** The schedule part of `validate_owner_update/3`. */
const scheduleChangeAllowed = (
  site: MonitoredSiteRow,
  status: string | null,
  schedule: string | null,
): boolean =>
  schedule === null || (status !== "paused" && (site.status !== "paused" || status === "verified"));

/**
 * The checks of an owner update. Port of `validate_owner_update/3`. Each
 * failure is `invalid_state_transition`.
 */
const ownerUpdateAllowed = (
  site: MonitoredSiteRow,
  status: string | null,
  schedule: string | null,
  now: number,
): boolean =>
  hasCurrentOwnership(site, now) &&
  statusChangeAllowed(site, status) &&
  scheduleChangeAllowed(site, status, schedule);

type TimedEvent = SiteEvent & { readonly occurredAt: number };

const STATUS_CHANGES: Readonly<Record<string, SiteChanges>> = {
  paused: { status: "paused", schedule: null, next_run_at: null, deferred_scheduled_for: null },
  verified: { status: "verified" },
};

/** The status and the schedule after the changes. */
const afterChanges = (
  site: MonitoredSiteRow,
  changes: SiteChanges,
): {
  readonly status: MonitoredSiteRow["status"];
  readonly schedule: MonitoredSiteRow["schedule"];
} => ({
  status: changes.status ?? site.status,
  schedule: changes.schedule === undefined ? site.schedule : changes.schedule,
});

/** Port of `validate_schedule_state/1` of the site changeset: a schedule needs a verified site with a policy. */
const scheduleStateValid = (site: MonitoredSiteRow, changes: SiteChanges): boolean => {
  const after = afterChanges(site, changes);
  return (
    after.schedule === null ||
    (after.status === "verified" &&
      site.ownership_expires_at !== null &&
      site.current_policy_version > 0)
  );
};

/** The site changes of an owner update. Port of `site_update_attrs/3`. */
const ownerChanges = (
  site: MonitoredSiteRow,
  params: {
    readonly locale: unknown;
    readonly status: string | null;
    readonly schedule: string | null;
  },
  now: number,
): Effect.Effect<SiteChanges, InvalidInput> => {
  if (params.schedule !== null && !isSchedule(params.schedule)) {
    return Effect.fail(new InvalidInput({ field: "schedule", code: "invalid_schedule" }));
  }
  const changes: SiteChanges = {
    ...(isLocale(params.locale) ? { locale: params.locale } : {}),
    ...(isSchedule(params.schedule)
      ? { schedule: params.schedule, next_run_at: updatedNextRunAt(site, now) }
      : {}),
    ...(params.status === null ? {} : STATUS_CHANGES[params.status]),
  };
  return scheduleStateValid(site, changes)
    ? Effect.succeed(changes)
    : Effect.fail(new InvalidInput({ field: "schedule", code: "invalid_schedule" }));
};

/** The status event of an owner update, if the status changes. */
const statusEvent = (
  before: MonitoredSiteRow["status"],
  after: MonitoredSiteRow["status"],
  now: number,
): Effect.Effect<ReadonlyArray<TimedEvent>> => {
  if (before !== "paused" && after === "paused") {
    return Effect.map(opaqueKey("status-paused", now * 1000), (eventKey) => [
      { kind: "monitoring_paused", eventKey, data: {}, occurredAt: now },
    ]);
  }
  if (before === "paused" && after === "verified") {
    return Effect.map(opaqueKey("status-resumed", now * 1000), (eventKey) => [
      { kind: "monitoring_resumed", eventKey, data: {}, occurredAt: now },
    ]);
  }
  return Effect.succeed([]);
};

/** The changes and events of an allowed owner update. Port of `site_update_attrs/3` and the events. */
const ownerUpdate = (
  site: MonitoredSiteRow,
  params: {
    readonly locale: unknown;
    readonly status: string | null;
    readonly schedule: string | null;
  },
  now: number,
): Effect.Effect<
  { readonly changes: SiteChanges; readonly events: ReadonlyArray<TimedEvent> },
  InvalidInput
> =>
  Effect.gen(function* () {
    const changes = yield* ownerChanges(site, params, now);
    const { status, schedule } = afterChanges(site, changes);
    const events = yield* statusEvent(site.status, status, now);
    if (status === "paused" || site.schedule === schedule || !isSchedule(schedule)) {
      return { changes, events };
    }
    const scheduleEvent: TimedEvent = {
      kind: "schedule_updated",
      eventKey: yield* opaqueKey("schedule", now * 1000),
      data: { schedule },
      // After the status event, so the timeline keeps the order.
      occurredAt: Arr.isReadonlyArrayEmpty(events) ? now : now + 1,
    };
    return { changes, events: [...events, scheduleEvent] };
  });

/**
 * Changes the locale, the schedule, or pauses or resumes a site. Port of
 * `update_site/2` and `update_owned_site/3` (`manage`).
 */
export const updateSite = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly params: unknown;
}): Effect.Effect<
  MonitoredSiteRow,
  NotFound | InvalidInput | StateConflict | QueryError,
  Monitoring | MonitoringAccess
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    const params = Schema.decodeUnknownOption(UpdateParams)(input.params);
    if (Option.isNone(params)) {
      return yield* new InvalidInput({ field: "params", code: "invalid_params" });
    }
    const monitoring = yield* Monitoring;
    const site = yield* orNotFound(monitoring.getSite(input.siteId));
    const now = yield* Clock.currentTimeMillis;
    const status = params.value.status ?? null;
    const schedule = params.value.schedule ?? null;
    if (!ownerUpdateAllowed(site, status, schedule, now)) {
      return yield* new StateConflict({ reason: "invalid_state_transition" });
    }
    const update = yield* ownerUpdate(site, { locale: params.value.locale, status, schedule }, now);
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    return yield* monitoring
      .changeSite(site, update.changes, update.events, authorization)
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          Effect.fail(new StateConflict({ reason: "changed" })),
        ),
      );
  });

/**
 * Starts the first schedule of a verified site. Port of `activate_site/3`
 * and `activate_owned_site/4` (`manage`). The read names the failed rule;
 * the batch checks every rule again.
 */
export const activateSite = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly schedule: unknown;
}): Effect.Effect<
  MonitoredSiteRow,
  NotFound | InvalidInput | StateConflict | QueryError,
  Monitoring | MonitoringAccess
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    if (!isSchedule(input.schedule)) {
      return yield* new InvalidInput({ field: "schedule", code: "invalid_schedule" });
    }
    const schedule = input.schedule;
    const monitoring = yield* Monitoring;
    const site = yield* orNotFound(monitoring.getSite(input.siteId));
    const now = yield* Clock.currentTimeMillis;
    if (site.schedule !== null) {
      return yield* new StateConflict({ reason: "already_active" });
    }
    if (site.status !== "verified" || !hasCurrentOwnership(site, now)) {
      return yield* new StateConflict({ reason: "ownership_required" });
    }
    if (Option.isNone(yield* monitoring.currentPolicy(site.id))) {
      return yield* new StateConflict({ reason: "missing_policy" });
    }
    const channels = yield* monitoring.channels(site.id);
    const accessChannel = Arr.some(
      channels,
      (channel) =>
        channel.kind === "email" &&
        channel.status === "verified" &&
        channel.access_managed &&
        channel.target_key === site.access_email_key &&
        channel.verified_at !== null,
    );
    if (!accessChannel) {
      return yield* new StateConflict({ reason: "missing_verified_email" });
    }
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    return yield* monitoring
      .activateSite({
        snapshot: site,
        schedule,
        nextRunAt: activationNextRunAt(schedule, now),
        event: {
          kind: "schedule_updated",
          // Not the policy version: a site that regains its ownership starts a
          // new schedule with the same policy.
          eventKey: yield* opaqueKey("activation", now * 1000),
          data: { schedule },
          occurredAt: now,
        },
        authorization,
      })
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          Effect.fail(new StateConflict({ reason: "changed" })),
        ),
      );
  });

/**
 * Deletes the private monitoring state of a site; the website and its scans
 * stay. Port of `delete_site/1` (API) and `delete_owned_site/2`
 * (`fresh_manage`).
 */
export const deleteSite = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
}): Effect.Effect<void, NotFound | QueryError, Monitoring | MonitoringAccess> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    const monitoring = yield* Monitoring;
    const now = yield* Clock.currentTimeMillis;
    const authorization = yield* authorizationStatements(input.actor, "fresh_manage", now);
    const deleted = yield* monitoring
      .deleteSite(input.siteId, authorization)
      .pipe(Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeed(false)));
    if (!deleted) {
      return yield* new NotFound();
    }
  });

// ── Policies ───────────────────────────────────────────────────────────

/** A policy request with problems. `problems` lists each field and code. */
export class PolicyRejected extends Schema.TaggedError<PolicyRejected>()(
  "@isagentready/monitoring/PolicyRejected",
  {
    problems: Schema.Array(Schema.Struct({ field: Schema.String, code: Schema.String })),
  },
) {}

/**
 * Creates the next immutable policy version, or returns the version of the
 * same request id (`replay: true`). Port of `create_policy/3` and
 * `create_owned_policy/4` (`manage`).
 */
export const createPolicy = (input: {
  readonly actor: SiteActor;
  readonly siteId: string;
  readonly body: unknown;
}): Effect.Effect<
  { readonly policy: MonitoringPolicyRow; readonly replay: boolean },
  NotFound | PolicyRejected | StateConflict | QueryError | ScanDocumentError,
  Monitoring | MonitoringAccess | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    yield* actorTarget(input.actor, input.siteId);
    const params = decodePolicyParams(input.body);
    if (Option.isNone(params)) {
      return yield* new PolicyRejected({ problems: [{ field: "params", code: "invalid_params" }] });
    }
    const monitoring = yield* Monitoring;
    const site = yield* orNotFound(monitoring.getSite(input.siteId));
    if (isUuid(params.value.request_id)) {
      const existing = yield* monitoring.policyByRequest(site.id, params.value.request_id);
      if (Option.isSome(existing)) {
        return { policy: existing.value, replay: true };
      }
    }
    const scanning = yield* Scanning;
    const baselineId = params.value.baseline_scan_id;
    const baselineRow = isUuid(baselineId) ? yield* scanning.getScan(baselineId) : Option.none();
    const baseline = Option.isNone(baselineRow)
      ? null
      : {
          websiteId: baselineRow.value.website_id,
          status: baselineRow.value.status,
          evidence: yield* loadScanEvidence(baselineRow.value.id),
          completedAt: baselineRow.value.completed_at,
        };
    const now = yield* Clock.currentTimeMillis;
    const valid = validatePolicy({
      params: params.value,
      site: {
        websiteId: site.website_id,
        status: site.status,
        ownershipExpiresAt: site.ownership_expires_at,
      },
      baseline,
      now,
    });
    if (!valid.ok) {
      return yield* new PolicyRejected({
        problems: Arr.map(valid.problems, (problem: PolicyProblem) => problem),
      });
    }
    const version = site.current_policy_version + 1;
    const baselineDate = DateTime.formatIsoDateUtc(
      DateTime.makeUnsafe(baseline?.completedAt ?? now),
    );
    const authorization = yield* authorizationStatements(input.actor, "manage", now);
    const policy = yield* monitoring
      .createPolicy({
        siteId: site.id,
        expectedPolicyVersion: site.current_policy_version,
        requestId: valid.policy.requestId,
        methodologyVersion: valid.policy.methodologyVersion,
        profile: valid.policy.profile,
        baselineScanId: valid.policy.baselineScanId,
        requiredChecks: valid.policy.requiredChecks,
        exceptions: valid.policy.exceptions,
        event: { ...baselineUpdatedEvent(version, baselineDate), occurredAt: now },
        authorization,
      })
      .pipe(
        Effect.catchTag("@isagentready/db/BatchConflict", () =>
          Effect.fail(new StateConflict({ reason: "changed" })),
        ),
      );
    return { policy, replay: policy.version !== version };
  });

// ── History ────────────────────────────────────────────────────────────

/**
 * A page of runs, newest first. `before` must be a run of this site.
 * Port of `list_runs/2`.
 */
export const listRuns = (input: {
  readonly siteId: string;
  readonly limit?: number | undefined;
  readonly before?: unknown;
}): Effect.Effect<ReadonlyArray<MonitoringRunRow>, InvalidInput | QueryError, Monitoring> =>
  Effect.gen(function* () {
    const monitoring = yield* Monitoring;
    const limit = Math.min(Math.max(Math.trunc(input.limit ?? 25), 1), 100);
    if (input.before === undefined || input.before === null) {
      return yield* monitoring.listRuns(input.siteId, { limit });
    }
    const cursor = isUuid(input.before)
      ? yield* monitoring.getRun(input.siteId, input.before)
      : Option.none();
    if (Option.isNone(cursor)) {
      return yield* new InvalidInput({ field: "before", code: "invalid_cursor" });
    }
    return yield* monitoring.listRuns(input.siteId, { limit, before: cursor.value });
  });

/** One run of a site, or `None` for an unknown or malformed id. Port of `get_run/2`. */
export const getRun = (
  siteId: string,
  runId: unknown,
): Effect.Effect<Option.Option<MonitoringRunRow>, QueryError, Monitoring> =>
  Effect.gen(function* () {
    if (!isUuid(runId)) {
      return Option.none();
    }
    return yield* (yield* Monitoring).getRun(siteId, runId);
  });

/** The HTTP status of the CI status endpoint for the latest run. Port of `status_code/1`. */
export const runStatusCode = (run: Pick<MonitoringRunRow, "status" | "conclusion">): number => {
  if (run.status === "awaiting_scan") {
    return 202;
  }
  if (run.conclusion === "failure") {
    return 412;
  }
  return run.conclusion === "error" ? 503 : 200;
};
