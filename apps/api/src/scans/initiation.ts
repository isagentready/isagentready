/**
 * The start of user scans. Port of `Scanning.initiate_scan/3` and
 * `Scanning.initiate_scans/3`.
 *
 * 1. Check every URL. An invalid URL creates nothing and counts nothing.
 * 2. Plan each website: reuse an active scan with a live workflow, reuse a
 *    completed scan inside the cooldown, replace an active scan without a
 *    live workflow, or create a new scan.
 * 3. Take one quota unit for each new or replaced scan.
 * 4. Create the scans in one D1 batch. Each insert checks its plan again; a
 *    plan that lost a race fails the batch. The quota then goes back, and
 *    the initiation plans again one time, as the Elixir retry does. After an
 *    error without a clear result, the scan ids show whether the batch
 *    committed.
 * 5. Start one workflow for each new scan. A workflow that does not start
 *    gets started by the cron repair.
 */
import type { WebsiteRow, ScanRow } from "@isagentready/db/Rows";
import { type ScanPlan, Scanning } from "@isagentready/db/Scanning";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { BatchError, DatabaseError, LimitExceeded, QueryError } from "@isagentready/db/Errors";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import { ProgressSink } from "./pipeline.ts";
import {
  refundUnits,
  reserveUnits,
  type ScanActor,
  ScanQuota,
  scanBuckets,
  type ScanLimits,
} from "./quota.ts";
import { scanTarget } from "./target.ts";
import { storedWebsiteTarget } from "./websiteDomain.ts";

/** A URL that is not a valid scan target. Nothing was created or counted. */
export class ScanValidationFailed extends Schema.TaggedError<ScanValidationFailed>()(
  "@isagentready/api/ScanValidationFailed",
  { message: Schema.String },
) {}

/** The quota of the client is used up. Nothing was created or counted. */
class ScanRateLimited extends Schema.TaggedError<ScanRateLimited>()(
  "@isagentready/api/ScanRateLimited",
  { retryAfterSeconds: Schema.Int, unitsRequired: Schema.Int },
) {}

/**
 * The request has no scan to give. Units go back when a plan lost a race. They
 * stay taken when a scan of this request ended before the request could read it.
 */
export class ScanCreationFailed extends Schema.TaggedError<ScanCreationFailed>()(
  "@isagentready/api/ScanCreationFailed",
  { reason: Schema.String },
) {}

/** A quota or workflow status call failed. After a late read, a scan can exist. */
export class ScanServiceUnavailable extends Schema.TaggedError<ScanServiceUnavailable>()(
  "@isagentready/api/ScanServiceUnavailable",
  { reason: Schema.String },
) {}

/**
 * A scan of this request ended before a late read, and its website has no
 * current scan. The scan keeps its unit. No second scan starts.
 */
class PaidScanEnded extends Schema.TaggedError<PaidScanEnded>()("@isagentready/api/PaidScanEnded", {
  scanId: Schema.String,
  websiteId: Schema.String,
}) {}

export type InitiationError =
  | PaidScanEnded
  | ScanValidationFailed
  | ScanRateLimited
  | ScanCreationFailed
  | ScanServiceUnavailable
  | DatabaseError
  | LimitExceeded;

/** The tag or class name of a cause, never its message. */
const causeKind = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  if (Predicate.isObject(error) && Predicate.isString(error["_tag"])) {
    return error["_tag"];
  }
  return error instanceof Error ? error.name : typeof error;
};

/**
 * Logs and gives the failure of a workflow start. The reason is a code with
 * the tag of the cause, not its text: the text of a dependency can hold a URL.
 */
export const workflowStartFailed = (
  scanId: string,
  cause: Cause.Cause<unknown>,
): Effect.Effect<never, ScanCreationFailed> => {
  const reason = `workflow_start:${causeKind(cause)}`;
  return Effect.logWarning("Scan workflow start failed").pipe(
    Effect.annotateLogs({ scanId, reason }),
    Effect.andThen(Effect.fail(new ScanCreationFailed({ reason }))),
  );
};

/** Maps any non-interrupt failure or defect to `ScanServiceUnavailable`. */
export const mapUnavailable =
  (operation: string) =>
  <A, R>(effect: Effect.Effect<A, never, R>): Effect.Effect<A, ScanServiceUnavailable, R> =>
    effect.pipe(
      Effect.catchCauseIf(
        (cause) => !Cause.hasInterruptsOnly(cause),
        (cause) =>
          Effect.fail(new ScanServiceUnavailable({ reason: `${operation}:${causeKind(cause)}` })),
      ),
    );

/** The workflows of one kind of scan, by scan id. */
export interface WorkflowControl {
  /** Whether a workflow runs or waits for this scan. */
  readonly isLive: (scanId: string) => Effect.Effect<boolean>;
  /** Starts the workflow. A second start of one scan id is the same run. */
  readonly start: (scanId: string) => Effect.Effect<void, ScanCreationFailed>;
}

/** The workflow of each scan, by scan id. */
export class ScanWorkflows extends Context.Service<ScanWorkflows, WorkflowControl>()(
  "@isagentready/api/ScanWorkflows",
) {}

export interface InitiationSettings {
  readonly limits: ScanLimits;
  /** An active scan that changed this recently counts as live. */
  readonly startGraceMs: number;
}

export type InitiationState = "created" | "active" | "cooldown";

export interface InitiatedScan {
  readonly scan: ScanRow;
  readonly website: WebsiteRow;
  readonly state: InitiationState;
}

interface InitiationResult {
  readonly scans: ReadonlyArray<InitiatedScan>;
  readonly unitsConsumed: number;
  /** The scans that this request created. After a late read, one can have ended already. */
  readonly createdIds: ReadonlyArray<string>;
}

type Prepared =
  | {
      readonly kind: "reuse";
      readonly scan: ScanRow;
      readonly website: WebsiteRow;
      readonly state: "active" | "cooldown";
    }
  | { readonly kind: "duplicate"; readonly websiteId: string }
  | { readonly kind: "new"; readonly website: WebsiteRow }
  | { readonly kind: "replace"; readonly website: WebsiteRow; readonly orphan: ScanRow };

/**
 * `active_scan_has_live_job?/1`. An active scan that changed inside the
 * grace time also counts as live: its workflow may not have started yet, or
 * its status may not show the run yet. Only an older active scan without a
 * live workflow is an orphan.
 */
export const hasLiveWorkflow = (
  workflows: WorkflowControl,
  scan: Pick<ScanRow, "id" | "updated_at">,
  settings: InitiationSettings,
): Effect.Effect<boolean, ScanServiceUnavailable> =>
  Effect.gen(function* () {
    const live = yield* workflows.isLive(scan.id).pipe(mapUnavailable("workflow_status"));
    if (live) {
      return true;
    }
    const now = yield* Clock.currentTimeMillis;
    return now - scan.updated_at < settings.startGraceMs;
  });

/** `broadcast_replacement/2`: a replaced scan fails one time for its subscribers. */
export const publishReplaced = (scanId: string): Effect.Effect<void, never, ProgressSink> =>
  Effect.flatMap(Effect.service(ProgressSink), (progress) =>
    progress.publish(scanId, {
      _tag: "Failed",
      error: "Scan had no executable background job and was replaced.",
    }),
  );

/** Starts the workflow of a created scan. A failed start stays for the cron repair. */
export const startWorkflow = (workflows: WorkflowControl, scanId: string): Effect.Effect<void> =>
  workflows.start(scanId).pipe(
    // A fixed reason: the text of the error can come from a dependency.
    Effect.catch(() =>
      Effect.logWarning("Scan workflow did not start; the cron repair starts it").pipe(
        Effect.annotateLogs({ scanId, reason: "workflow_start" }),
      ),
    ),
  );

/**
 * Runs a creation batch that took units. `None` means that a plan lost a
 * race. Units go back only when the batch created nothing. D1 can commit a
 * batch and still report a `DatabaseError`, so `stored` reads the rows by id.
 * When that read fails too, the units stay taken: the error costs the client
 * its units, never a free scan. A scan from that read can have ended already.
 * Each other error means that the batch did not run or that it rolled back.
 */
export const createPaid = <A, RC, RS, RF>(batch: {
  readonly create: Effect.Effect<A, BatchError, RC>;
  readonly stored: Effect.Effect<Option.Option<A>, QueryError, RS>;
  readonly refund: Effect.Effect<void, ScanServiceUnavailable, RF>;
}): Effect.Effect<Option.Option<A>, QueryError | ScanServiceUnavailable, RC | RS | RF> =>
  Effect.gen(function* () {
    const created = yield* Effect.result(batch.create);
    if (created._tag === "Success") {
      return Option.some(created.success);
    }
    const error = created.failure;
    if (error._tag === "@isagentready/db/DatabaseError") {
      const stored = yield* batch.stored.pipe(Effect.mapError(() => error));
      if (Option.isSome(stored)) {
        return stored;
      }
    }
    yield* batch.refund;
    return error._tag === "@isagentready/db/BatchConflict" ? Option.none<A>() : yield* error;
  });

/**
 * Starts the workflow of a created scan. A scan from a late read can have
 * ended, for example when another request replaced it. This request already
 * paid for one scan, so it takes the `current` scan and creates no second one.
 */
export const startCreated = <A extends { readonly scan: Pick<ScanRow, "id" | "status"> }, E, R>(
  workflows: WorkflowControl,
  created: A,
  current: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  created.scan.status === "pending" || created.scan.status === "running"
    ? // A scan can still end before this start. Its workflow then finds a row that is not
      // active and does nothing.
      Effect.as(startWorkflow(workflows, created.scan.id), created)
    : current;

/** `prepare_website_initiation/3`. */
const prepareWebsite = (website: WebsiteRow, settings: InitiationSettings) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const workflows = yield* ScanWorkflows;
    const recent = yield* scanning.activeOrRecentScan(website.id);
    if (Option.isNone(recent)) {
      return { kind: "new", website } satisfies Prepared;
    }
    const scan = recent.value;
    if (scan.status === "pending" || scan.status === "running") {
      return (yield* hasLiveWorkflow(workflows, scan, settings))
        ? ({ kind: "reuse", scan, website, state: "active" } satisfies Prepared)
        : ({ kind: "replace", website, orphan: scan } satisfies Prepared);
    }
    return { kind: "reuse", scan, website, state: "cooldown" } satisfies Prepared;
  });

/** `prepare_scan_initiations/2`: one plan per URL, duplicates of a website reuse the first plan. */
const prepareAll = (
  targets: ReadonlyArray<{ readonly url: string; readonly domain: string }>,
  settings: InitiationSettings,
) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const prepared: Array<Prepared> = [];
    const seen = new Set<string>();
    for (const target of targets) {
      const website = yield* scanning.findOrCreateWebsite(yield* storedWebsiteTarget(target));
      if (seen.has(website.id)) {
        prepared.push({ kind: "duplicate", websiteId: website.id });
      } else {
        seen.add(website.id);
        prepared.push(yield* prepareWebsite(website, settings));
      }
    }
    return prepared;
  });

/** A website that needs a new scan. */
type Planned = Extract<Prepared, { readonly kind: "new" | "replace" }>;

const isPlanned = (item: Prepared): item is Planned =>
  item.kind === "new" || item.kind === "replace";

const planOf = (item: Planned): ScanPlan =>
  item.kind === "replace"
    ? { kind: "replace", websiteId: item.website.id, orphan: item.orphan }
    : { kind: "new", websiteId: item.website.id };

/** The active or recent scan of the website of an ended scan. It creates nothing. */
const currentScan = ({ scan, website }: InitiatedScan, settings: InitiationSettings) =>
  Effect.gen(function* () {
    const current = yield* prepareWebsite(website, settings);
    return current.kind === "reuse"
      ? ({ scan: current.scan, website, state: current.state } satisfies InitiatedScan)
      : yield* new PaidScanEnded({ scanId: scan.id, websiteId: website.id });
  });

/** `initiation_results/2`: the result of each URL, in order. */
const resultsOf = (
  prepared: ReadonlyArray<Prepared>,
  paid: ReadonlyArray<InitiatedScan>,
): ReadonlyArray<InitiatedScan> => {
  const byWebsite = new Map<string, InitiatedScan>();
  const results: Array<InitiatedScan> = [];
  let index = 0;
  for (const item of prepared) {
    if (item.kind === "duplicate") {
      const first = byWebsite.get(item.websiteId);
      if (first !== undefined) {
        results.push(first);
      }
      continue;
    }
    if (item.kind === "reuse") {
      const result = { scan: item.scan, website: item.website, state: item.state };
      byWebsite.set(item.website.id, result);
      results.push(result);
      continue;
    }
    const result = paid[index];
    index += 1;
    if (result !== undefined) {
      byWebsite.set(item.website.id, result);
      results.push(result);
    }
  }
  return results;
};

type Attempt =
  | { readonly _tag: "Done"; readonly result: InitiationResult }
  | { readonly _tag: "Replan" }
  | { readonly _tag: "Denied"; readonly retryAfterSeconds: number; readonly units: number };

/** One plan, one quota decision, one batch. */
const attempt = (
  targets: ReadonlyArray<{ readonly url: string; readonly domain: string }>,
  actor: ScanActor,
  settings: InitiationSettings,
) =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const workflows = yield* ScanWorkflows;
    const random = yield* SecureRandom.SecureRandom;
    const prepared = yield* prepareAll(targets, settings);
    const planned = Arr.filter(prepared, isPlanned);
    const units = planned.length;
    if (units === 0) {
      return {
        _tag: "Done",
        result: { scans: resultsOf(prepared, []), unitsConsumed: 0, createdIds: [] },
      } satisfies Attempt;
    }
    const buckets = scanBuckets(actor, settings.limits);
    const requestId = yield* random.uuidV4();
    const reserved = yield* reserveUnits(buckets, requestId, units).pipe(
      mapUnavailable("quota_consume"),
    );
    if (reserved._tag === "Denied") {
      return {
        _tag: "Denied",
        retryAfterSeconds: reserved.retryAfterSeconds,
        units,
      } satisfies Attempt;
    }
    const ids = yield* Effect.forEach(planned, () => random.uuidV4());
    const created = yield* createPaid({
      create: scanning.createScans(
        Arr.zipWith(planned, ids, (item, id) => ({ ...planOf(item), id })),
        { methodologyVersion },
      ),
      // One batch creates all scans or none, and one read sees all of them or none.
      stored: Effect.map(
        scanning.getScans(ids),
        Option.liftPredicate((scans) => scans.length === ids.length),
      ),
      refund: refundUnits(buckets, requestId).pipe(mapUnavailable("quota_refund")),
    });
    if (Option.isNone(created)) {
      return { _tag: "Replan" } satisfies Attempt;
    }
    // `broadcast_replaced_initiations/2`: each replaced scan fails one time.
    yield* Effect.forEach(
      planned,
      (item) => (item.kind === "replace" ? publishReplaced(item.orphan.id) : Effect.void),
      { discard: true },
    );
    // Each scan starts before the first failure ends the request.
    const settled = yield* Effect.forEach(
      Arr.zip(created.value, planned),
      ([scan, { website }]) => {
        const paid: InitiatedScan = { scan, website, state: "created" };
        return Effect.result(startCreated(workflows, paid, currentScan(paid, settings)));
      },
    );
    const paid = yield* Effect.forEach(settled, Effect.fromResult);
    return {
      _tag: "Done",
      result: { scans: resultsOf(prepared, paid), unitsConsumed: units, createdIds: ids },
    } satisfies Attempt;
  });

/** `validate_initiation_urls/1`: the first invalid URL stops the initiation. */
const validTargets = (
  urls: ReadonlyArray<string>,
): Effect.Effect<
  ReadonlyArray<{ readonly url: string; readonly domain: string }>,
  ScanValidationFailed
> =>
  Effect.forEach(urls, (url) => {
    const target = scanTarget(url);
    return target.ok
      ? Effect.succeed({ url: target.url, domain: target.domain })
      : Effect.fail(new ScanValidationFailed({ message: target.message }));
  });

type Next =
  | { readonly _tag: "Return"; readonly result: InitiationResult }
  | { readonly _tag: "Fail"; readonly error: ScanRateLimited | ScanCreationFailed }
  | { readonly _tag: "Retry"; readonly deniedUnits: number | undefined };

/**
 * The decision after one attempt. A lost race plans again one time. A quota
 * denial plans again one time, and fails when the new plan does not need
 * fewer units (`retry_quota_denial/6`).
 */
const nextAfter = (result: Attempt, retriesLeft: number, deniedUnits: number | undefined): Next => {
  switch (result._tag) {
    case "Done":
      return { _tag: "Return", result: result.result };
    case "Replan":
      return retriesLeft > 0
        ? { _tag: "Retry", deniedUnits }
        : { _tag: "Fail", error: new ScanCreationFailed({ reason: "active_scan_changed" }) };
    case "Denied":
      return retriesLeft > 0 && (deniedUnits === undefined || result.units < deniedUnits)
        ? { _tag: "Retry", deniedUnits: result.units }
        : {
            _tag: "Fail",
            error: new ScanRateLimited({
              retryAfterSeconds: result.retryAfterSeconds,
              unitsRequired: result.units,
            }),
          };
    default: {
      const exhaustive: never = result;
      return exhaustive;
    }
  }
};

/**
 * Starts the scans of one or more URLs as one quota decision. Only a new or
 * a replaced scan uses a unit.
 */
export const initiateScans = (
  urls: ReadonlyArray<string>,
  actor: ScanActor,
  settings: InitiationSettings,
): Effect.Effect<
  InitiationResult,
  InitiationError,
  Scanning | ScanQuota | ScanWorkflows | ProgressSink | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const targets = yield* validTargets(urls);
    let deniedUnits: number | undefined;
    for (let retriesLeft = 1; ; retriesLeft -= 1) {
      const next = nextAfter(yield* attempt(targets, actor, settings), retriesLeft, deniedUnits);
      if (next._tag === "Return") {
        return next.result;
      }
      if (next._tag === "Fail") {
        return yield* next.error;
      }
      deniedUnits = next.deniedUnits;
    }
  });
