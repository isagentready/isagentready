/**
 * The view of a monitoring page for one browser session. Port of `mount/3`
 * of `MonitoringLive` with `MonitoringAccess.on_mount/4`, `authorize_route/2`
 * and the dashboard loads.
 *
 * - A missing, ended or unknown session gives the same view as no session.
 *   A site route then gives `PrivateAccessRequired`, also for a site that
 *   does not exist, so a view never shows that a site exists.
 * - A workspace session sees a site of its account only; another site id is
 *   the same `PrivateAccessRequired`.
 * - A site with an ownership that is not current gives `reverify`: the page
 *   shows the recovery and no manage action.
 */
import { Monitoring } from "@isagentready/db/Monitoring";
import { Outcomes } from "@isagentready/db/Outcomes";
import { MonitoringAccess } from "@isagentready/db/MonitoringAccess";
import type {
  MonitoredSiteRow,
  MonitoringRunRow,
  OutcomeImportBatchRow,
} from "@isagentready/db/Rows";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import {
  authorizeSession,
  type ProofInstructions,
  type SessionAccess,
} from "@isagentready/monitoring/Access";
import {
  type DashboardProjection,
  type DashboardSnapshot,
  loadDashboard,
  projectDashboard,
} from "@isagentready/monitoring/Dashboard";
import { recordName } from "@isagentready/monitoring/DnsOwnership";
import type { NotFound } from "@isagentready/monitoring/Errors";
import { maskEmail } from "@isagentready/monitoring/EventData";
import { deriveChallenge, proofUrl } from "@isagentready/monitoring/Ownership";
import { eligibleBaselines } from "@isagentready/monitoring/RecommendedBaseline";
import { loadScanEvidence } from "@isagentready/monitoring/ScanEvidence";
import { activationNextRunAt } from "@isagentready/monitoring/Schedule";
import { MonitoringSecrets } from "@isagentready/monitoring/Secrets";
import { isSessionFresh } from "@isagentready/monitoring/SessionPolicy";
import { hasCurrentOwnership } from "@isagentready/monitoring/Sites";
import type {
  HistoryRun,
  MonitoringView,
  OutcomeImports,
  Projection,
  SelectedCheck,
  StartingPoint,
  ViewAnswer,
  WorkspaceSite,
} from "@isagentready/monitoring-page/model";
import { makeCheckpointCatalog } from "@isagentready/scanner/checkpoint-catalog";
import { checkpointJourneyStep } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

/** The request of a view. */
interface ViewRequest {
  /** The raw value of the session cookie, or an empty string. */
  readonly sessionToken: string;
  readonly siteId: string | null;
  readonly newSite: boolean;
}

/** The services of a view. */
export type ViewServices =
  | Monitoring
  | MonitoringAccess
  | Outcomes
  | Scanning
  | ScanDocumentStore
  | MonitoringSecrets;

const RUNS_LIMIT = 25;

const noSession = (siteId: string | null): ViewAnswer => ({
  view:
    siteId === null
      ? { _tag: "Acquisition", sessionSiteId: null }
      : { _tag: "PrivateAccessRequired", siteId },
  sessionValid: false,
  sessionKind: "none",
});

const instructionsOf = (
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

/** The instructions of the proof that a setup selected. Port of `existing_proof_instructions/1`. */
const setupInstructions = (
  access: Extract<SessionAccess, { readonly capability: "setup" }>,
  domain: string,
): Effect.Effect<ProofInstructions | null, never, MonitoringSecrets> =>
  Effect.gen(function* () {
    const setup = access.pendingSetup;
    if (setup.proof_method === null) {
      return null;
    }
    const challenge = yield* deriveChallenge((yield* MonitoringSecrets).challengeKey, {
      kind: "pending_setup",
      id: setup.id,
      version: setup.proof_version,
    });
    return instructionsOf(setup.proof_method, challenge, domain, setup.challenge_expires_at);
  });

/** The instructions of a site with an open challenge. Port of `retained_proof_instructions/1`. */
const retainedInstructions = (
  site: MonitoredSiteRow,
  domain: string,
  now: number,
): ProofInstructions | null =>
  site.ownership_method !== null &&
  site.ownership_challenge !== null &&
  site.ownership_challenge !== "" &&
  site.challenge_expires_at !== null &&
  site.challenge_expires_at > now
    ? instructionsOf(
        site.ownership_method,
        site.ownership_challenge,
        domain,
        site.challenge_expires_at,
      )
    : null;

const domainOf = (websiteId: string): Effect.Effect<string, QueryError, Scanning> =>
  Effect.map(
    Effect.flatMap(Effect.service(Scanning), (scanning) => scanning.getWebsite(websiteId)),
    (website) => Option.match(website, { onNone: () => "", onSome: (row) => row.domain }),
  );

/** Port of `latest_result/1` of `Accounts`. */
const latestResult = (run: MonitoringRunRow | undefined): WorkspaceSite["latestResult"] => {
  if (run === undefined) {
    return "not_available_yet";
  }
  if (run.status === "awaiting_scan") {
    return "in_progress";
  }
  if (run.status === "scan_failed") {
    return "failed";
  }
  if (run.methodology_changed) {
    return "review_needed";
  }
  switch (run.conclusion) {
    case "success":
      return "on_track";
    case "failure":
      return "needs_attention";
    case "neutral":
      return "no_change";
    case "error":
      return "failed";
    default:
      return "not_available_yet";
  }
};

/**
 * Port of `workspace_status/1` of `Accounts`. A site with an expired ownership
 * needs a confirmation, as its own page says: no check runs for it.
 */
const workspaceStatus = (site: MonitoredSiteRow, now: number): WorkspaceSite["status"] => {
  if (site.status === "pending") {
    return "setting_up";
  }
  if (!hasCurrentOwnership(site, now)) {
    return "needs_confirmation";
  }
  if (site.status === "paused") {
    return "paused";
  }
  return site.schedule === null ? "setting_up" : "active";
};

/** Port of `Accounts.workspace_site_summaries/1`. */
const workspaceSites = (
  accountId: string,
  sites: ReadonlyArray<MonitoredSiteRow>,
): Effect.Effect<ReadonlyArray<WorkspaceSite>, QueryError, Monitoring | Scanning> =>
  Effect.gen(function* () {
    const runs = yield* (yield* Monitoring).latestRunsForAccount(accountId);
    const now = yield* Clock.currentTimeMillis;
    return yield* Effect.forEach(sites, (site) =>
      Effect.map(domainOf(site.website_id), (domain): WorkspaceSite => {
        const run = runs.get(site.id);
        const status = workspaceStatus(site, now);
        return {
          id: site.id,
          domain,
          status,
          latestResult: latestResult(run),
          latestResultAt: run === undefined ? null : (run.evaluated_at ?? run.inserted_at),
          nextCheckAt: status === "needs_confirmation" ? null : site.next_run_at,
        };
      }),
    );
  });

const practices = (update: unknown): Projection["standardsUpdate"] => {
  if (typeof update !== "object" || update === null) {
    return null;
  }
  const list: unknown = Reflect.get(update, "practices");
  return {
    actionRequired: Reflect.get(update, "action_required") === true,
    practices: Arr.filterMap(Arr.isArray(list) ? list : [], (practice: unknown) => {
      const name: unknown =
        typeof practice === "object" && practice !== null ? Reflect.get(practice, "name") : null;
      const status: unknown =
        typeof practice === "object" && practice !== null ? Reflect.get(practice, "status") : null;
      return typeof name === "string" && typeof status === "string"
        ? Result.succeed({ name, status })
        : Result.failVoid;
    }),
  };
};

const timelineBodyKey = (item: DashboardProjection["timeline"][number]): string => {
  if (item.bodyKey !== "future_checks_use_selected_frequency") {
    return item.bodyKey;
  }
  const frequency = item.bodyArgs["frequency"];
  return frequency === "every_day" || frequency === "every_week"
    ? `${item.bodyKey}.${frequency}`
    : item.bodyKey;
};

const projectionView = (projection: DashboardProjection): Projection => ({
  state: projection.state,
  displayState: projection.displayState,
  statusDescriptor: projection.statusDescriptor,
  operation: projection.bodyArgs.operation,
  selectedResult: projection.bodyArgs.selectedResult.status,
  selectedResultAt: projection.bodyArgs.selectedResult.checkedAt,
  frequency: projection.bodyArgs.frequency,
  selectedCheckCount: projection.bodyArgs.selectedCheckCount,
  lastCheckedAt: projection.lastCheckedAt,
  nextCheckAt: projection.nextCheckAt,
  delivery: projection.delivery,
  timeline: Arr.map(projection.timeline, (item) => ({
    titleKey: item.titleKey,
    bodyKey: timelineBodyKey(item),
    occurredAt: item.occurredAt,
    action: item.action,
    delivery: item.delivery,
  })),
  standardsUpdate: practices(projection.bodyArgs.standardsUpdate),
});

const catalog = makeCheckpointCatalog({ host: "isagentready.com" });

/** The 2027-01 journey step of a checkpoint id, or `null` for an unknown id. */
export const checkStage = (id: string): string | null =>
  checkpointJourneyStep(id, catalog.definition(id)?.stage ?? null);

/** Port of `selected_check_summaries/1`. */
const selectedChecks = (
  snapshot: DashboardSnapshot,
): Effect.Effect<ReadonlyArray<SelectedCheck>, never, Scanning | ScanDocumentStore> =>
  Effect.gen(function* () {
    const policy = snapshot.policy;
    if (policy === null) {
      return [];
    }
    const evidence = yield* Effect.option(loadScanEvidence(policy.baseline_scan_id));
    if (Option.isNone(evidence)) {
      return [];
    }
    const byId = new Map(
      Arr.map(evidence.value.checkpoints, (point) => [point.checkpointId, point]),
    );
    const required: unknown = policy.required_checks;
    return Arr.filterMap(Arr.isArray(required) ? required : [], (requirement: unknown) => {
      const id: unknown =
        typeof requirement === "object" && requirement !== null
          ? Reflect.get(requirement, "id")
          : null;
      const level: unknown =
        typeof requirement === "object" && requirement !== null
          ? Reflect.get(requirement, "minimum_status")
          : null;
      const point = typeof id === "string" ? byId.get(id) : undefined;
      return point === undefined
        ? Result.failVoid
        : Result.succeed({
            id: point.checkpointId,
            name: point.name ?? point.checkpointId,
            level: typeof level === "string" ? level : "pass",
            status: point.status,
            stage: checkStage(point.checkpointId),
          });
    });
  }).pipe(Effect.orElseSucceed(() => []));

const historyOf = (runs: ReadonlyArray<MonitoringRunRow>): ReadonlyArray<HistoryRun> =>
  Arr.map(runs, (run) => ({
    id: run.id,
    status: run.status,
    conclusion: run.conclusion,
    scheduledFor: run.scheduled_for,
    completedAt: run.evaluated_at,
    methodologyChanged: run.methodology_changed,
  }));

const usableResult = (run: MonitoringRunRow): boolean =>
  run.status === "evaluated" &&
  (run.conclusion === "success" || run.conclusion === "failure" || run.conclusion === "neutral");

/** Port of `monitoring_result/1`. */
const resultTarget = (
  snapshot: DashboardSnapshot,
): { readonly scanId: string; readonly kind: "current" | "previous" | "starting" } | null => {
  const latest = snapshot.latestRun;
  if (latest !== null && usableResult(latest)) {
    return { scanId: latest.scan_id, kind: "current" };
  }
  const previous = Arr.findFirst(
    snapshot.runs,
    (run) => usableResult(run) && run.id !== latest?.id && run.scan_id !== latest?.scan_id,
  );
  if (Option.isSome(previous)) {
    return { scanId: previous.value.scan_id, kind: "previous" };
  }
  const baselineAvailable =
    latest === null || latest.status === "awaiting_scan" || latest.status === "scan_failed";
  return baselineAvailable && snapshot.policy !== null
    ? { scanId: snapshot.policy.baseline_scan_id, kind: "starting" }
    : null;
};

/** Port of `load_starting_point_data/1`. */
const startingPoints = (
  site: MonitoredSiteRow,
): Effect.Effect<
  {
    readonly options: ReadonlyArray<StartingPoint>;
    readonly scan: {
      readonly scanId: string;
      readonly state: "pending" | "running" | "completed" | "failed";
    } | null;
  },
  QueryError,
  Monitoring | Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const options = yield* eligibleBaselines(site.website_id).pipe(
      Effect.catchTags({
        "@isagentready/monitoring/NotFound": () => Effect.succeed([]),
        "@isagentready/db/ScanDocumentError": () => Effect.succeed([]),
      }),
    );
    const active = Option.getOrNull(
      yield* (yield* Scanning).activeOrRecentStartingScan(site.website_id),
    );
    return {
      options: Arr.map(options, (option): StartingPoint => ({
        scanId: option.scan.id,
        completedAt: option.scan.completed_at,
        score: option.scan.overall_score,
        grade: option.scan.letter_grade,
        stale: option.stale,
        checks: Arr.map(option.checks, (check) => ({
          id: check.id,
          name: check.name ?? check.id,
          category: check.category,
          minimumStatus: check.minimumStatus,
          selected: check.selected,
          eligible: check.eligible,
        })),
      })),
      scan:
        active === null || active.status === "canceled"
          ? null
          : { scanId: active.id, state: active.status },
    };
  });

const DAY_MS = 86_400_000;

/** The default range of `Outcomes.Timeline`: the last 90 days up to and with today (UTC). */
const TIMELINE_DAYS = 90;

const outcomeImportOf = (batch: OutcomeImportBatchRow): OutcomeImports["imports"][number] => ({
  id: batch.id,
  sourceType: batch.source_type,
  dateFrom: batch.source_date_from,
  dateTo: batch.source_date_to,
  acceptedRows: batch.accepted_rows,
  rejectedRows: batch.rejected_rows,
  retainedUntil: batch.retention_expires_at,
});

/** `YYYY-MM-DD` of a UTC day. */
const isoDay = (millis: number): string => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(millis));

/**
 * The outcome import panel. Port of `assign_outcomes/3` of `MonitoringLive`:
 * only a session that manages a verified site with a current ownership
 * (`Outcomes.authorize_verified_site/1`; a paused site has none) gets it.
 * `supplemental` follows `outcome_evidence_present?/1` over the default
 * timeline of 90 days up to today: a completed import that overlaps the
 * range (the fallback of Phoenix needs one), or an intervention in the
 * range. Phoenix shows no evidence for a site without a policy. The browser
 * tasks of Phoenix are dropped.
 */
const outcomeImports = (
  site: MonitoredSiteRow,
  capability: "manage" | "reverify",
  hasPolicy: boolean,
  now: number,
): Effect.Effect<OutcomeImports | null, QueryError, Outcomes> =>
  Effect.gen(function* () {
    if (
      capability !== "manage" ||
      site.status !== "verified" ||
      site.ownership_expires_at === null ||
      site.ownership_expires_at <= now
    ) {
      return null;
    }
    const outcomes = yield* Outcomes;
    const batches = yield* outcomes.listImports(site.id);
    const tomorrow = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
    const from = tomorrow - TIMELINE_DAYS * DAY_MS;
    const firstDay = isoDay(from);
    const lastDay = isoDay(tomorrow - DAY_MS);
    const inRange = Arr.some(
      batches,
      (batch) =>
        batch.status === "completed" &&
        batch.source_date_from <= lastDay &&
        batch.source_date_to >= firstDay,
    );
    const supplemental =
      hasPolicy && (inRange || (yield* outcomes.interventions(site.id, from, tomorrow)).length > 0);
    return { imports: Arr.map(batches, outcomeImportOf), supplemental };
  });

const siteView = (
  access:
    | Extract<SessionAccess, { readonly capability: "manage" | "reverify" }>
    | {
        readonly session: SessionAccess["session"];
        readonly site: MonitoredSiteRow;
        readonly capability: "manage" | "reverify";
      },
  workspace: boolean,
): Effect.Effect<MonitoringView, QueryError | NotFound, ViewServices> =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const snapshot = yield* loadDashboard({
      siteId: access.site.id,
      runsLimit: RUNS_LIMIT,
      eventsLimit: RUNS_LIMIT,
    });
    const site = snapshot.site;
    const domain = yield* domainOf(site.website_id);
    const projection = projectDashboard(snapshot, { capability: access.capability });
    const starting =
      snapshot.policy === null && access.capability === "manage"
        ? yield* startingPoints(site)
        : null;
    return {
      _tag: "Site",
      capability: access.capability,
      workspace,
      site: {
        id: site.id,
        domain,
        status: site.status,
        schedule: site.schedule,
        maskedEmail: site.access_email === null ? null : maskEmail(site.access_email),
      },
      sensitiveReady: isSessionFresh(access.session, now),
      projection: projectionView(projection),
      hasPolicy: snapshot.policy !== null,
      activationEstimates:
        projection.state === "configure_alerts"
          ? { daily: activationNextRunAt("daily", now), weekly: activationNextRunAt("weekly", now) }
          : undefined,
      selectedChecks: yield* selectedChecks(snapshot),
      history: historyOf(snapshot.runs),
      instructions: retainedInstructions(site, domain, now),
      startingPoints: starting === null ? null : starting.options,
      baselineScan: starting?.scan ?? null,
      result: resultTarget(snapshot),
      outcomeImports: yield* outcomeImports(site, access.capability, snapshot.policy !== null, now),
    };
  });

const workspaceView = (
  request: ViewRequest,
  access: Extract<SessionAccess, { readonly capability: "workspace" }>,
): Effect.Effect<ViewAnswer, QueryError, ViewServices> =>
  Effect.gen(function* () {
    if (request.siteId === null) {
      return {
        view: request.newSite
          ? { _tag: "WorkspaceNewSite" }
          : { _tag: "Workspace", sites: yield* workspaceSites(access.accountId, access.sites) },
        sessionValid: true,
        sessionKind: "workspace",
      };
    }
    const site = Arr.findFirst(access.sites, (row) => row.id === request.siteId);
    if (Option.isNone(site)) {
      return {
        view: { _tag: "PrivateAccessRequired", siteId: request.siteId },
        sessionValid: true,
        sessionKind: "workspace",
      };
    }
    const capability = hasCurrentOwnership(site.value, yield* Clock.currentTimeMillis)
      ? "manage"
      : "reverify";
    return {
      view: yield* siteView({ session: access.session, site: site.value, capability }, true).pipe(
        Effect.catchTag("@isagentready/monitoring/NotFound", () =>
          Effect.succeed<MonitoringView>({
            _tag: "PrivateAccessRequired",
            siteId: site.value.id,
          }),
        ),
      ),
      sessionValid: true,
      sessionKind: "workspace",
    };
  });

const setupView = (
  request: ViewRequest,
  access: Extract<SessionAccess, { readonly capability: "setup" }>,
): Effect.Effect<ViewAnswer, QueryError, Scanning | MonitoringSecrets> =>
  Effect.gen(function* () {
    if (request.siteId !== null) {
      return {
        view: { _tag: "PrivateAccessRequired", siteId: request.siteId },
        sessionValid: true,
        sessionKind: "setup",
      };
    }
    const domain = yield* domainOf(access.pendingSetup.website_id);
    return {
      view: { _tag: "Setup", domain, instructions: yield* setupInstructions(access, domain) },
      sessionValid: true,
      sessionKind: "setup",
    };
  });

/** The view of a request. */
export const buildView = (
  request: ViewRequest,
): Effect.Effect<ViewAnswer, QueryError | ScanDocumentError, ViewServices> =>
  Effect.gen(function* () {
    if (request.sessionToken === "") {
      return noSession(request.siteId);
    }
    const access = yield* authorizeSession(request.sessionToken).pipe(
      Effect.catchTag("@isagentready/monitoring/NotFound", () => Effect.succeed(null)),
    );
    if (access === null) return noSession(request.siteId);
    switch (access.capability) {
      case "setup":
        return yield* setupView(request, access);
      case "workspace":
        return yield* workspaceView(request, access);
      case "manage":
      case "reverify": {
        if (request.siteId === null) {
          return {
            view: { _tag: "Acquisition", sessionSiteId: access.site.id },
            sessionValid: true,
            sessionKind: "site",
          };
        }
        if (request.siteId !== access.site.id) {
          return {
            view: { _tag: "PrivateAccessRequired", siteId: request.siteId },
            sessionValid: true,
            sessionKind: "site",
          };
        }
        return {
          view: yield* siteView(access, false).pipe(
            Effect.catchTag("@isagentready/monitoring/NotFound", () =>
              Effect.succeed<MonitoringView>({
                _tag: "PrivateAccessRequired",
                siteId: access.site.id,
              }),
            ),
          ),
          sessionValid: true,
          sessionKind: "site",
        };
      }
      default: {
        const exhaustive: never = access;
        return exhaustive;
      }
    }
  });
