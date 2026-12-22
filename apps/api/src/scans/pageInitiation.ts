/**
 * The start of a page scan: one URL with a path. It follows the steps of
 * `initiation.ts` for its own scan stream. It reads and writes no site scan
 * and no website, so a page scan cannot start, block or reuse a site scan.
 *
 * 1. Check the URL. An invalid URL creates nothing and counts nothing.
 * 2. Plan: reuse an active page scan with a live workflow, reuse a page scan
 *    completed inside the cooldown, replace an active page scan without a
 *    live workflow, or create a new page scan.
 * 3. Take one unit from each bucket of the client and of the domain. A
 *    denial creates no row, so a denied path uses no storage.
 * 4. Create the target and the page scan in one batch. The batch checks the
 *    plan again. When it rolls back, the units go back. After a lost race,
 *    the initiation plans again one time. After an error without a clear
 *    result, the page scan id shows whether the batch committed.
 * 5. Start the workflow. The cron repair starts a workflow that did not start.
 *
 * No log line here holds the path: a path can hold a token.
 */
import type { DatabaseError, LimitExceeded } from "@isagentready/db/Errors";
import {
  type Page,
  type PageScanDetail,
  type PageScanPlan,
  PageScanning,
} from "@isagentready/db/PageScanning";
import type { PageScanRow, PageTargetRow } from "@isagentready/db/Rows";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  hasLiveWorkflow,
  type InitiationSettings,
  type InitiationState,
  mapUnavailable,
  publishReplaced,
  ScanCreationFailed,
  type ScanServiceUnavailable,
  ScanValidationFailed,
  startWorkflow,
  type WorkflowControl,
} from "./initiation.ts";
import type { ProgressSink } from "./pipeline.ts";
import {
  type ClientActor,
  pageScanBuckets,
  refundUnits,
  reserveUnits,
  type ScanQuota,
} from "./quota.ts";
import { pageTarget } from "./target.ts";

/** The workflow of each page scan, by page scan id. A site scan has its own workflows. */
export class PageScanWorkflows extends Context.Service<PageScanWorkflows, WorkflowControl>()(
  "@isagentready/api/PageScanWorkflows",
) {}

/**
 * A limit is used up. Nothing was created or counted. `scan_quota` is the
 * quota of the client, which site scans share. `page_scan_budget` is a
 * budget of the domain.
 */
class PageScanRateLimited extends Schema.TaggedError<PageScanRateLimited>()(
  "@isagentready/api/PageScanRateLimited",
  {
    reason: Schema.Literals(["scan_quota", "page_scan_budget"]),
    retryAfterSeconds: Schema.Int,
  },
) {}

type PageInitiationError =
  | ScanValidationFailed
  | PageScanRateLimited
  | ScanCreationFailed
  | ScanServiceUnavailable
  | DatabaseError
  | LimitExceeded;

interface InitiatedPageScan extends PageScanDetail {
  readonly state: InitiationState;
}

type Prepared =
  | { readonly kind: "reuse"; readonly result: InitiatedPageScan }
  | { readonly kind: "new" }
  | { readonly kind: "replace"; readonly target: PageTargetRow; readonly orphan: PageScanRow };

type Attempt =
  | { readonly _tag: "Done"; readonly result: InitiatedPageScan }
  | {
      readonly _tag: "Retry";
      /** The answer when no try is left. */
      readonly error: PageScanRateLimited | ScanCreationFailed;
    };

const validPage = (url: string): Effect.Effect<Page, ScanValidationFailed> => {
  const target = pageTarget(url);
  return target.ok
    ? Effect.succeed({
        domain: target.domain,
        origin: Str.slice(0, -1)(target.url),
        path: target.path,
      })
    : Effect.fail(new ScanValidationFailed({ message: target.message }));
};

/** The plan of a page. It only reads. */
const prepare = (page: Page, settings: InitiationSettings) =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    const workflows = yield* PageScanWorkflows;
    const targets = yield* pageScanning.targetsByDomain(page.domain, page.path);
    const target = Arr.findFirst(targets, ({ origin }) => origin === page.origin);
    if (Option.isNone(target)) {
      return { kind: "new" } satisfies Prepared;
    }
    const recent = yield* pageScanning.activeOrRecentScan(target.value.id);
    if (Option.isNone(recent)) {
      return { kind: "new" } satisfies Prepared;
    }
    const scan = recent.value;
    const reuse = (state: "active" | "cooldown"): Prepared => ({
      kind: "reuse",
      result: { scan, target: target.value, state },
    });
    if (scan.status === "completed") {
      return reuse("cooldown");
    }
    return (yield* hasLiveWorkflow(workflows, scan, settings))
      ? reuse("active")
      : ({ kind: "replace", target: target.value, orphan: scan } satisfies Prepared);
  });

const planOf = (
  page: Page,
  prepared: Exclude<Prepared, { readonly kind: "reuse" }>,
): PageScanPlan =>
  prepared.kind === "replace"
    ? { kind: "replace", targetId: prepared.target.id, orphan: prepared.orphan }
    : { kind: "new", page };

/**
 * Creates the page scan of a plan. `None` means that the plan lost a race.
 * Units go back only when no page scan exists. D1 can commit a batch and
 * still report an error, so a read of the page scan id decides. When that
 * read fails too, the units stay taken: the error costs the client one unit,
 * never a free scan. A page scan from that read can have ended already.
 */
const create = <R>(plan: PageScanPlan, refund: Effect.Effect<void, ScanServiceUnavailable, R>) =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    const random = yield* SecureRandom.SecureRandom;
    const scanId = yield* random.uuidV4();
    const created = yield* pageScanning
      .createScans([{ ...plan, id: scanId }], { methodologyVersion })
      .pipe(Effect.result);
    if (created._tag === "Success") {
      return Arr.head(created.success);
    }
    const error = created.failure;
    if (error._tag === "@isagentready/db/BatchConflict") {
      yield* refund;
      return Option.none<PageScanDetail>();
    }
    const stored = yield* pageScanning.getScanDetail(scanId).pipe(Effect.mapError(() => error));
    if (Option.isSome(stored)) {
      return stored;
    }
    yield* refund;
    return yield* error;
  });

/** One plan, one quota decision, one page scan. */
const attempt = (page: Page, actor: ClientActor, settings: InitiationSettings) =>
  Effect.gen(function* () {
    const workflows = yield* PageScanWorkflows;
    const random = yield* SecureRandom.SecureRandom;
    const prepared = yield* prepare(page, settings);
    if (prepared.kind === "reuse") {
      return { _tag: "Done", result: prepared.result } satisfies Attempt;
    }
    const buckets = pageScanBuckets(actor, page.domain, settings.limits);
    const requestId = yield* random.uuidV4();
    const reserved = yield* reserveUnits(buckets, requestId, 1).pipe(
      mapUnavailable("quota_consume"),
    );
    if (reserved._tag === "Denied") {
      // Another request can hold the last unit for this page: its scan is then a reuse.
      return {
        _tag: "Retry",
        error: new PageScanRateLimited({
          reason: reserved.bucket.reason,
          retryAfterSeconds: reserved.retryAfterSeconds,
        }),
      } satisfies Attempt;
    }
    const created = yield* create(
      planOf(page, prepared),
      refundUnits(buckets, requestId).pipe(mapUnavailable("quota_refund")),
    );
    if (Option.isNone(created)) {
      return {
        _tag: "Retry",
        error: new ScanCreationFailed({ reason: "active_page_scan_changed" }),
      } satisfies Attempt;
    }
    if (prepared.kind === "replace") {
      yield* publishReplaced(prepared.orphan.id);
    }
    const { scan } = created.value;
    if (scan.status !== "pending" && scan.status !== "running") {
      // The read came late: another request replaced this page scan. This request already
      // paid for one page scan, so it reuses the current one and never creates a second one.
      const current = yield* prepare(page, settings);
      return current.kind === "reuse"
        ? ({ _tag: "Done", result: current.result } satisfies Attempt)
        : yield* new ScanCreationFailed({ reason: "active_page_scan_changed" });
    }
    // A page scan can still end before this start. Its workflow then finds a row that is not
    // active and does nothing, as for a site scan.
    yield* startWorkflow(workflows, scan.id);
    return { _tag: "Done", result: { ...created.value, state: "created" } } satisfies Attempt;
  });

/**
 * Starts the page scan of one URL, or gives the active or the recent page
 * scan of its target. Only a new or a replaced page scan takes units. A lost
 * race and a denial plan again one time.
 */
export const initiatePageScan = (
  url: string,
  actor: ClientActor,
  settings: InitiationSettings,
): Effect.Effect<
  InitiatedPageScan,
  PageInitiationError,
  PageScanning | ScanQuota | PageScanWorkflows | ProgressSink | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const page = yield* validPage(url);
    const first = yield* attempt(page, actor, settings);
    if (first._tag === "Done") {
      return first.result;
    }
    const second = yield* attempt(page, actor, settings);
    return second._tag === "Done" ? second.result : yield* second.error;
  });
