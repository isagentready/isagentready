/**
 * The run lifecycle of a site audit: the functions that the audit workflow
 * calls. Port of `Jobs.AuditJob`, `claim_run/3`, `complete_run/2`,
 * `fail_run/3` and `Lifeline`.
 *
 * Trigger and retry contract:
 * - The Worker starts one workflow instance per attempt of a run, with
 *   `workflowStart(run)`: after a paid webhook event, a recheck and a retry
 *   (`Orders.ts` returns the run), and for each start of `rescueAuditRuns`.
 * - The workflow calls `claimAuditRun` with the attempt of its start, then
 *   `auditStep` until it returns `finished` or `stop`. Each call is one
 *   workflow step.
 * - Every function is safe to repeat and safe when two run at the same
 *   time: each write is a compare-and-set on the run status, the generation,
 *   the attempt and the stored crawl position. A repeated step reads the
 *   stored crawl and continues from it. A skip names the position of its
 *   page, so a repeated skip does not skip the next page.
 * - An attempt that is late, because the next attempt claimed the run, writes
 *   nothing and stops.
 * - A Cron Trigger calls `rescueAuditRuns` every few minutes. It ends a run
 *   with a usable stored report or without an attempt left, and returns the
 *   runs to start again. When R2 does not answer, a run without an attempt left
 *   waits for a later pass.
 */
import type { BatchError, QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { SiteAuditRescueRow, SiteAuditRunRow } from "@isagentready/db/Rows";
import { claimRefusal, MAX_ATTEMPTS, type RunClaim, SiteAudits } from "@isagentready/db/SiteAudits";
import { methodologyVersion } from "@isagentready/scanner/methodology";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import * as Result from "effect/Result";
import * as Base64Url from "effect/encoding/Base64Url";
import { sanitizeUtf8 } from "@isagentready/scanner/utf8";
import { sha256, utf8 } from "./Crypto.ts";
import { AuditEngine, type NextPageInput } from "./AuditEngine.ts";
import { type CrawlState, coverage, nextUrl, recordPage } from "./Crawler.ts";
import {
  type AuditContext,
  auditTimeoutMillis,
  finishAudit,
  type PageStep,
  skipNextPage,
} from "./Engine.ts";
import type { AuditEngineUnavailable } from "./Errors.ts";
import { type AuditReport, failedPage, toJson } from "./Report.ts";
import type { StoredText } from "./ReportObjects.ts";
import { AuditPage, decodeReportText } from "./ReportWire.ts";

/**
 * The store of the finished reports: the R2 object
 * `site-audits/<run id>/<generation>.json`. Each generation has its own
 * object, so a retry stores its own report.
 */
export interface ReportStoreShape {
  /**
   * Stores the report of an attempt when its generation has no report yet, or
   * has the report of an earlier attempt. Returns the report that the store
   * has and its SHA-256. Two racing last steps so agree on one report.
   */
  readonly putOnce: (runId: string, claim: RunClaim, report: string) => Effect.Effect<StoredText>;
  /** The report that this attempt stored. A report of another attempt does not count. */
  readonly readOwn: (
    runId: string,
    claim: RunClaim,
  ) => Effect.Effect<Option.Option<StoredText>, ScanDocumentError>;
}

export class ReportStore extends Context.Service<ReportStore, ReportStoreShape>()(
  "@isagentready/site-audits/ReportStore",
) {}

interface MemoryReport {
  readonly attempt: number;
  readonly report: string;
}

/** An in-memory report store for tests. */
export const memoryReportStore: Layer.Layer<ReportStore> = Layer.effect(
  ReportStore,
  Effect.map(Ref.make(new Map<string, MemoryReport>()), (reports) => ({
    putOnce: (runId: string, { generation, attempt }: RunClaim, report: string) =>
      Effect.flatMap(
        Ref.modify(reports, (known): readonly [string, Map<string, MemoryReport>] => {
          const key = `${runId}/${generation}`;
          const stored = known.get(key);
          return stored === undefined || stored.attempt < attempt
            ? [report, new Map(known).set(key, { attempt, report })]
            : [stored.report, known];
        }),
        (stored) =>
          Effect.map(sha256(utf8(stored)), (digest) => ({ report: stored, sha256: digest })),
      ),
    readOwn: (runId: string, { generation, attempt }: RunClaim) =>
      Effect.gen(function* () {
        const stored = (yield* Ref.get(reports)).get(`${runId}/${generation}`);
        return stored?.attempt === attempt
          ? Option.some({ report: stored.report, sha256: yield* sha256(utf8(stored.report)) })
          : Option.none();
      }),
  })),
);

/** `failure_message/1`: the text that the order page shows for a failed run. */
export const failureMessage = (reason: string): string =>
  reason === "timeout"
    ? "The audit exceeded its time limit. You can retry it."
    : "The audit could not complete. You can retry it.";

/**
 * The robots rules as one base64url text: one line per rule, `A` or `D` and
 * the pattern. JSON writes a control character of a pattern as 6 bytes, so
 * rules of a 500 KiB robots.txt could pass the 2 MB value limit of D1 as a
 * JSON array. Base64url grows the text by one third at most.
 */
const encodeRules = (rules: CrawlState["rules"]): string =>
  Base64Url.encode(
    utf8(
      Arr.join(
        Arr.map(rules, ([directive, pattern]) => `${directive === "allow" ? "A" : "D"}${pattern}`),
        "\n",
      ),
    ),
  );

const decodeRules = (text: string): CrawlState["rules"] => {
  const bytes = Base64Url.decode(text);
  if (Result.isFailure(bytes) || bytes.success.length === 0) {
    return [];
  }
  return Arr.map(Str.split(sanitizeUtf8(bytes.success), "\n"), (line) => [
    Str.startsWith(line, "A") ? "allow" : "disallow",
    Str.slice(line, 1),
  ]);
};

/** The stored crawl: the fixed context and the crawl without its URL lists. */
const StoredCrawl = Schema.Struct({
  context: Schema.Struct({
    requested: Schema.String,
    target: Schema.String,
    version: Schema.String,
    deadline: Schema.Int,
    limit: Schema.Int,
  }),
  crawl: Schema.Struct({
    target: Schema.String,
    limit: Schema.Int,
    discoveredLimit: Schema.Int,
    rules: Schema.String,
    robotsState: Schema.Literals(["missing", "available", "unavailable"]),
    reasons: Schema.Array(Schema.String),
    truncated: Schema.Boolean,
    scanned: Schema.Int,
    failed: Schema.Int,
    blocked: Schema.Int,
    sitemapCount: Schema.Int,
    excluded: Schema.Int,
    queueHead: Schema.Int,
  }),
});
type StoredCrawl = typeof StoredCrawl.Type;

const decodeStored = Schema.decodeUnknownOption(StoredCrawl);
const decodePage = Schema.decodeUnknownOption(AuditPage);

const storedOf = (context: AuditContext, crawl: CrawlState): StoredCrawl => {
  const { queue, seen, rules, ...rest } = crawl;
  return {
    context,
    crawl: { ...rest, rules: encodeRules(rules), queueHead: seen.length - queue.length },
  };
};

const crawlOf = (stored: StoredCrawl, urls: ReadonlyArray<string>): CrawlState => {
  const { queueHead, rules, ...rest } = stored.crawl;
  return { ...rest, rules: decodeRules(rules), seen: urls, queue: urls.slice(queueHead) };
};

/**
 * Gives a rescued attempt a full crawl window from its claim, while keeping
 * the stored deadline when it is later (as on the first attempt).
 */
const contextOf = (stored: AuditContext, run: SiteAuditRunRow): AuditContext => ({
  ...stored,
  deadline: Math.max(stored.deadline, (run.started_at ?? 0) + auditTimeoutMillis),
});

/** The outcome of a claim. */
export type ClaimOutcome =
  | { readonly kind: "claimed"; readonly run: SiteAuditRunRow }
  | { readonly kind: "stop"; readonly reason: string };

/** A run and the attempt that claimed it. Each step names it, so that a late attempt writes nothing. */
export interface ClaimedRun extends RunClaim {
  readonly runId: string;
}

/** The attempt that runs the run at the time of the read. */
const claimOf = (run: SiteAuditRunRow): ClaimedRun => ({
  runId: run.id,
  generation: run.generation,
  attempt: run.attempts,
});

/** Why a step of `claimed` must stop, or `None` when its attempt still runs the run. */
const stopReason = (
  run: SiteAuditRunRow,
  { generation, attempt }: RunClaim,
): Option.Option<"not_running" | "attempt_replaced"> => {
  if (run.status !== "running") return Option.some("not_running");
  return run.generation === generation && run.attempts === attempt
    ? Option.none()
    : Option.some("attempt_replaced");
};

/**
 * `perform/1` up to the claim: starts attempt `attempt` of a run. A workflow
 * instance claims one attempt: the attempt count of the run when the
 * instance starts, plus one (see `workflowStart`). A repeated claim of the
 * same attempt returns the claimed run again and counts nothing, so a
 * retried claim step is safe. A run with spent attempts fails. An unpaid,
 * finished or stale run, or a late attempt, stops the workflow without a change.
 */
export const claimAuditRun = (
  runId: string,
  attempt: number,
  generation: number,
): Effect.Effect<ClaimOutcome, QueryError, SiteAudits> =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    const before = yield* audits.getRunWithOrder(runId);
    if (Option.isNone(before)) {
      return { kind: "stop", reason: "not_found" };
    }
    const { run: current, order } = before.value;
    if (order.status === "paid" && Option.isNone(stopReason(current, { generation, attempt }))) {
      return { kind: "claimed", run: current };
    }
    const claimed = yield* audits.claimRun(runId, attempt, generation);
    if (Option.isSome(claimed)) {
      return { kind: "claimed", run: claimed.value };
    }
    const found = yield* audits.getRunWithOrder(runId);
    const reason = Option.getOrElse(
      Option.flatMap(found, (value) => claimRefusal(value.run, value.order, attempt, generation)),
      () => "not_claimable" as const,
    );
    if (reason === "retry_limit") {
      // All attempts are used, so the last one is the attempt of the run.
      yield* failAuditRun({ runId, generation, attempt: MAX_ATTEMPTS }, "retry_limit");
    }
    return { kind: "stop", reason };
  });

/**
 * Fails the run of an instance that got no slot in the audit queue. It counts
 * the attempt of the instance. When another instance already claimed the
 * attempt, nothing changes. Returns `true` when the caller must free the place
 * of the attempt: at the time of the read, no instance runs the attempt and
 * the owner did not start a new generation.
 */
export const failUnclaimedRun = (
  { runId, ...claim }: ClaimedRun,
  reason: string,
): Effect.Effect<boolean, QueryError, SiteAudits> =>
  Effect.gen(function* () {
    const audits = yield* SiteAudits;
    if (Option.isSome(yield* audits.failUnclaimed(runId, claim, failureMessage(reason)))) {
      return true;
    }
    const found = yield* audits.getRunWithOrder(runId);
    return !Option.exists(
      found,
      ({ run }) =>
        run.generation !== claim.generation ||
        (run.status === "running" && run.attempts >= claim.attempt),
    );
  });

/** How the Worker starts the workflow of a run: the instance id and the attempt to claim. */
export interface WorkflowStart {
  readonly run: SiteAuditRunRow;
  /** `<run id>-<generation>-<attempt>`: Workflows refuses a second instance with this id. */
  readonly instanceId: string;
  readonly attempt: number;
}

/** The start of the next attempt of a run, from its stored attempt count. */
export const workflowStart = (run: SiteAuditRunRow): WorkflowStart => {
  const attempt = run.attempts + 1;
  return { run, attempt, instanceId: `${run.id}-${run.generation}-${attempt}` };
};

/** The outcome of one step. */
export type StepOutcome =
  | { readonly kind: "continue" }
  | { readonly kind: "finished"; readonly status: "completed" | "failed" }
  | { readonly kind: "stop"; readonly reason: string };

/** The stored crawl of a claimed run, or the reason to stop. */
const loadClaimed = (claimed: ClaimedRun) =>
  Effect.gen(function* () {
    const loaded = yield* (yield* SiteAudits).loadCrawl(claimed.runId);
    if (Option.isNone(loaded)) {
      return { kind: "stop", reason: "not_running" } as const;
    }
    const reason = stopReason(loaded.value.run, claimed);
    return Option.isSome(reason)
      ? ({ kind: "stop", reason: reason.value } as const)
      : ({ kind: "loaded", ...loaded.value } as const);
  });

/** The end of a run with the report that the store has. An unreadable report fails the run without it. */
const outcomeOf = ({ report, sha256: digest }: StoredText) => {
  const scanned = Option.map(decodeReportText(report), ({ coverage: pages }) => pages.scanned);
  return Option.getOrElse(scanned, () => 0) > 0
    ? ({ status: "completed", reportSha256: digest } as const)
    : ({
        status: "failed",
        error: failureMessage("no_pages"),
        reportSha256: Option.isSome(scanned) ? digest : null,
      } as const);
};

/**
 * Stores the report and finishes the run. The status comes from the report
 * that the store has: a step that runs again can build another report.
 */
const finishWithReport = (
  run: SiteAuditRunRow,
  report: AuditReport,
): Effect.Effect<StepOutcome, QueryError, SiteAudits | ReportStore> =>
  Effect.gen(function* () {
    // A late attempt stops here. When it loses the run after this read, the store keeps the report
    // of the later attempt, or that attempt replaces the report of this one.
    const current = Option.flatMap(yield* (yield* SiteAudits).getRunWithOrder(run.id), (found) =>
      stopReason(found.run, claimOf(run)),
    );
    if (Option.isSome(current)) {
      return { kind: "stop", reason: current.value };
    }
    const stored = yield* (yield* ReportStore).putOnce(run.id, claimOf(run), yield* toJson(report));
    const outcome = outcomeOf(stored);
    const finished = yield* Effect.result(
      (yield* SiteAudits).finishRun(run.id, outcome, claimOf(run)),
    );
    if (finished._tag === "Failure") {
      if (finished.failure._tag !== "@isagentready/db/BatchConflict") {
        return yield* finished.failure;
      }
      // Another instance of the attempt can have failed the run before this report was in the store.
      yield* correctFailure(claimOf(run));
    }
    return { kind: "finished", status: outcome.status };
  });

/** Writes a step. A conflict means that another attempt wrote it first: the next step reads again. */
const saveStep = (
  run: SiteAuditRunRow,
  previousSeen: number,
  context: AuditContext,
  crawl: CrawlState,
  page: AuditPage | null,
): Effect.Effect<StepOutcome, QueryError, SiteAudits> =>
  Effect.gen(function* () {
    const saved = yield* Effect.result(
      (yield* SiteAudits).saveCrawlStep({
        ...claimOf(run),
        position: run.crawl_position,
        state: storedOf(context, crawl),
        progress: coverage(crawl),
        page,
        newUrls: Arr.map(crawl.seen.slice(previousSeen), (url, index) => ({
          seq: previousSeen + index,
          url,
        })),
      }),
    );
    if (saved._tag === "Failure" && saved.failure._tag !== "@isagentready/db/BatchConflict") {
      return yield* saved.failure;
    }
    return { kind: "continue" };
  });

/**
 * One workflow step of a claimed run. The first step prepares the audit;
 * each later step audits one page; the last step builds and stores the
 * report and finishes the run.
 */
export const auditStep = (
  claimed: ClaimedRun,
): Effect.Effect<
  StepOutcome,
  QueryError | BatchError | AuditEngineUnavailable,
  SiteAudits | ReportStore | AuditEngine
> =>
  Effect.gen(function* () {
    const loaded = yield* loadClaimed(claimed);
    if (loaded.kind === "stop") {
      return loaded;
    }
    const { run, urls } = loaded;
    return run.crawl_position === 0
      ? yield* firstStep(run)
      : yield* pageStep(run, urls, (input) =>
          Effect.gen(function* () {
            const { context, crawl } = input;
            const now = yield* Clock.currentTimeMillis;
            if (
              now < context.deadline &&
              crawl.scanned + crawl.failed + crawl.blocked < crawl.limit
            ) {
              const next = nextUrl(crawl);
              if (next !== null && !next.allowed) {
                // Robots-excluded URLs need no container RPC or network I/O.
                return {
                  crawl: recordPage(next.state, "blocked"),
                  page: failedPage(next.url, "blocked", "robots_excluded"),
                  done: false,
                };
              }
            }
            return yield* Effect.flatMap(Effect.service(AuditEngine), (engine) =>
              engine.nextPage(input),
            );
          }),
        );
  });

/**
 * One workflow step that records the next page of the frontier as failed
 * with `reason`, without a fetch. The workflow calls it when the runner
 * stopped on that page two times. The first step cannot be skipped: the
 * run fails with the reason. `position` is the crawl position of the page:
 * when the crawl already passed it, the skip changes nothing. A call without
 * it comes from a step that an earlier version of the Worker stored.
 */
export const skipAuditPage = (
  claimed: ClaimedRun,
  reason: string,
  position?: number,
): Effect.Effect<StepOutcome, QueryError | BatchError, SiteAudits | ReportStore> =>
  Effect.gen(function* () {
    const loaded = yield* loadClaimed(claimed);
    if (loaded.kind === "stop") {
      return loaded;
    }
    const { run, urls } = loaded;
    if (position !== undefined && position !== run.crawl_position) {
      return { kind: "continue" };
    }
    if (run.crawl_position === 0) {
      // Another instance can store the first step after the read: the next step then continues.
      return (yield* failAuditRun(claimed, reason, 0))
        ? { kind: "finished", status: "failed" }
        : { kind: "continue" };
    }
    return yield* pageStep(run, urls, (input) => Effect.succeed(skipNextPage(input.crawl, reason)));
  });

type StepServices = SiteAudits | ReportStore | AuditEngine;

/** The first step: prepares the audit, or finishes the run with the report of a failed start. */
const firstStep = (
  run: SiteAuditRunRow,
): Effect.Effect<StepOutcome, QueryError | BatchError | AuditEngineUnavailable, StepServices> =>
  Effect.gen(function* () {
    const found = yield* (yield* SiteAudits).getRunWithOrder(run.id);
    if (Option.isNone(found)) {
      return { kind: "stop", reason: "not_found" };
    }
    const engine = yield* AuditEngine;
    const prepared = yield* Effect.result(
      engine.prepare({
        url: found.value.order.url,
        maxPages: found.value.order.max_pages,
        version: methodologyVersion,
        timeoutMillis: auditTimeoutMillis,
      }),
    );
    if (prepared._tag === "Failure") {
      if (prepared.failure._tag === "@isagentready/site-audits/AuditEngineUnavailable") {
        return yield* prepared.failure;
      }
      yield* failAuditRun(claimOf(run), "invalid_audit_url");
      return { kind: "finished", status: "failed" };
    }
    return prepared.success.kind === "failed"
      ? yield* finishWithReport(run, prepared.success.report)
      : yield* saveStep(run, 0, prepared.success.context, prepared.success.crawl, null);
  });

/**
 * A later step: `next` gives the result of the next page, or the step
 * finishes the run with the report when the crawl ends.
 */
const pageStep = <E, R>(
  run: SiteAuditRunRow,
  urls: ReadonlyArray<string>,
  next: (input: NextPageInput) => Effect.Effect<PageStep, E, R>,
): Effect.Effect<StepOutcome, QueryError | BatchError | E, SiteAudits | ReportStore | R> =>
  Effect.gen(function* () {
    const stored = decodeStored(run.crawl_state);
    if (Option.isNone(stored)) {
      yield* failAuditRun(claimOf(run), "invalid_crawl_state");
      return { kind: "finished", status: "failed" };
    }
    const context = contextOf(stored.value.context, run);
    const step = yield* next({ context, crawl: crawlOf(stored.value, urls) });
    if (step.page !== null || !step.done) {
      return yield* saveStep(run, urls.length, context, step.crawl, step.page);
    }
    const pages = Arr.flatMap(
      yield* (yield* SiteAudits).crawlPages(run.id, run.generation),
      (page) => Option.toArray(decodePage(page)),
    );
    return yield* finishWithReport(run, yield* finishAudit({ context, crawl: step.crawl, pages }));
  });

/**
 * `fail_run/3`: fails a running run with the message of its reason, only for
 * the attempt that runs it, and only at `position` when the call names one.
 * Returns `false` when the run already ended, another attempt runs it, or the
 * crawl is at another position. A database error goes to the caller, which must try
 * again: the write can be missing. A second try changes nothing when it is not.
 */
export const failAuditRun = (
  { runId, ...claim }: ClaimedRun,
  reason: string,
  position?: number,
): Effect.Effect<boolean, QueryError, SiteAudits> =>
  Effect.flatMap(Effect.service(SiteAudits), (audits) =>
    audits
      .finishRun(
        runId,
        { status: "failed", error: failureMessage(reason), reportSha256: null },
        claim,
        position,
      )
      .pipe(
        Effect.as(true),
        Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeed(false)),
      ),
  );

const logNoAnswer = (runId: string) => (error: QueryError | ScanDocumentError) =>
  Effect.logWarning("End of an audit: no answer of a store").pipe(
    Effect.annotateLogs({ runId, error: error._tag }),
  );

type StoredOutcome = ReturnType<typeof outcomeOf>;
type CompletedOutcome = Extract<StoredOutcome, { readonly status: "completed" }>;

/** The end of a run with the report that this attempt stored, when it is readable and has a scanned page. */
const storedOutcome = ({
  runId,
  ...claim
}: ClaimedRun): Effect.Effect<Option.Option<CompletedOutcome>, ScanDocumentError, ReportStore> =>
  Effect.map(
    Effect.flatMap(Effect.service(ReportStore), (store) => store.readOwn(runId, claim)),
    (own) =>
      Option.filter(
        Option.map(own, outcomeOf),
        (outcome): outcome is CompletedOutcome => outcome.status === "completed",
      ),
  );

/**
 * Completes a failed run when the store now has a readable report of its
 * attempt with a scanned page. The digest comes from the bytes of this read.
 * When R2 does not answer, the failure stays, and the rescue tries again.
 */
const correctFailure = (
  claimed: ClaimedRun,
): Effect.Effect<Option.Option<"completed">, QueryError, SiteAudits | ReportStore> =>
  Effect.gen(function* () {
    const { runId, ...claim } = claimed;
    const stored = yield* storedOutcome(claimed).pipe(
      Effect.tapError(logNoAnswer(runId)),
      Effect.orElseSucceed(() => Option.none()),
    );
    if (Option.isNone(stored)) {
      return Option.none();
    }
    const audits = yield* SiteAudits;
    const row = yield* audits.completeFailedRun(runId, stored.value.reportSha256, claim);
    return Option.map(row, () => "completed" as const);
  });

const failedOutcome = (reason: string): StoredOutcome => ({
  status: "failed",
  error: failureMessage(reason),
  reportSha256: null,
});

/**
 * Writes the end of a run. `None`: the attempt does not run the run now, or
 * its crawl is not at `position` when the call names one.
 */
const endWith = (
  { runId, ...claim }: ClaimedRun,
  outcome: StoredOutcome,
  position?: number,
): Effect.Effect<Option.Option<StoredOutcome["status"]>, QueryError, SiteAudits> =>
  Effect.flatMap(Effect.service(SiteAudits), (audits) =>
    audits.finishRun(runId, outcome, claim, position).pipe(
      Effect.as(Option.some(outcome.status)),
      Effect.catchTag("@isagentready/db/BatchConflict", () => Effect.succeedNone),
    ),
  );

/**
 * Ends the run of an attempt that must stop with `reason`. When the attempt
 * already stored a readable report with a scanned page, the run finishes with
 * it: only the write to D1 was missing. Else the run fails. Another instance
 * of the attempt can store its report just before the failure, so a second look
 * in the store then corrects the failure. When the report comes later, the
 * instance that stores it corrects the failure. Returns the new status, or
 * `None` when the attempt does not run the run now.
 */
export const endAuditRun = (
  claimed: ClaimedRun,
  reason: string,
): Effect.Effect<
  Option.Option<StoredOutcome["status"]>,
  QueryError | ScanDocumentError,
  SiteAudits | ReportStore
> =>
  Effect.gen(function* () {
    const stored = yield* storedOutcome(claimed);
    const ended = yield* endWith(
      claimed,
      Option.getOrElse(stored, () => failedOutcome(reason)),
    );
    if (Option.contains(ended, "completed")) {
      return ended;
    }
    return Option.orElse(yield* correctFailure(claimed), () => ended);
  });

/** `@audit_rescue_after`: a running audit without a stored step for this long is abandoned. */
export const abandonedAfterMillis = 65 * 60_000;

/** A queued run without a claim for this long has lost its workflow. */
export const unclaimedAfterMillis = 5 * 60_000;

/** An abandoned run without an attempt left waits this long, from its last step, for an answer of R2. */
export const storeWaitMillis = 24 * 60 * 60_000;

/**
 * After this time, a rescue pass handles its other runs as if R2 does not
 * answer. The pass so ends in time for its restarts. The runs come in the order
 * of their last step, so the runs at the front end first.
 */
const readBudgetMillis = 2 * 60_000;

/** The time between two passes of the rescue: the Cron Trigger of the Worker. */
const passMillis = 5 * 60_000;

/** The rescue looks for the report of a failed run for this long after the failure. */
export const correctionMillis = 60 * 60_000;

/** The result of a rescue pass. */
export interface Rescue {
  /**
   * Abandoned runs that do not start again: no attempt can start, or the run
   * is completed. The caller frees the slot and the container of each.
   */
  readonly abandoned: ReadonlyArray<string>;
  /** The abandoned runs that D1 confirmed as completed: the attempt had stored its report. Also the corrected failed runs. */
  readonly completed: ReadonlyArray<string>;
  /** The abandoned runs that D1 confirmed as failed. */
  readonly failed: ReadonlyArray<string>;
  /** Runs to start again: the caller starts one workflow instance for each start. */
  readonly restart: ReadonlyArray<WorkflowStart>;
}

/**
 * What the rescue did with an abandoned run. `wait`: the next pass looks at it
 * again. `active`: an instance works on the run, so it is not abandoned.
 */
type AbandonedEnd = StoredOutcome["status"] | "restart" | "wait" | "active";

/**
 * Ends an abandoned run with the report that its attempt stored. A run without
 * such a report starts again, or fails when no attempt can start: the attempts
 * are spent, or the order got a refund. A refund does not stop an active run, so
 * the rescue ends a refunded run in the same way as a paid one. When R2
 * does not answer, a run that can start again does so, and another run waits: it
 * fails in the first pass after `storeWaitMillis`. A run whose crawl moved after
 * the pass read it stays as it is. An error only logs, so the pass continues.
 */
const endAbandoned = (
  run: SiteAuditRescueRow,
  idle: number,
  canRead: boolean,
): Effect.Effect<AbandonedEnd, never, SiteAudits | ReportStore> =>
  Effect.gen(function* () {
    const canStart = run.can_start === 1;
    const stored = canRead
      ? yield* storedOutcome(claimOf(run)).pipe(Effect.tapError(logNoAnswer(run.id)), Effect.option)
      : Option.none();
    if (Option.isNone(stored) && !canStart && idle < storeWaitMillis) {
      return "wait";
    }
    const own = Option.flatten(stored);
    if (Option.isNone(own) && canStart) {
      return "restart";
    }
    const outcome = Option.getOrElse(own, () => failedOutcome("abandoned"));
    return yield* endWith(claimOf(run), outcome, run.crawl_position).pipe(
      Effect.map(Option.getOrElse(() => "active" as const)),
      Effect.tapError(logNoAnswer(run.id)),
      Effect.orElseSucceed(() => "wait" as const),
    );
  });

/** Corrects a failed run whose report came late. An error only logs, so the pass continues. */
const isCorrected = (
  run: SiteAuditRunRow,
): Effect.Effect<boolean, never, SiteAudits | ReportStore> =>
  correctFailure(claimOf(run)).pipe(
    Effect.map(Option.isSome),
    Effect.tapError(logNoAnswer(run.id)),
    Effect.orElseSucceed(() => false),
  );

/** The time without progress after which the rescue looks at a run. */
const lostAfterMillis = (run: SiteAuditRunRow): number =>
  run.status === "queued" ? unclaimedAfterMillis : abandonedAfterMillis;

/**
 * `Lifeline.rescue_jobs/1`: a running run without progress for 65 minutes
 * ends when its attempt stored a readable report with a scanned page, or when
 * no attempt can start. Else it starts again (`endAbandoned`). A queued run
 * without a claim for 5 minutes starts again. The pass also corrects a run that
 * failed in the last hour while its report came into the store.
 */
export const rescueAuditRuns: Effect.Effect<Rescue, QueryError, SiteAudits | ReportStore> =
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const canRead = Effect.map(
      Clock.currentTimeMillis,
      (millis) => millis - now < readBudgetMillis,
    );
    const runs = yield* (yield* SiteAudits).rescueRuns(
      now - correctionMillis,
      Math.floor(now / passMillis),
    );
    const lost = Arr.filter(
      runs,
      (run) => run.status !== "failed" && now - run.updated_at >= lostAfterMillis(run),
    );
    const ends = yield* Effect.forEach(lost, (run) =>
      Effect.gen(function* () {
        if (run.status === "queued") {
          return { run, end: "restart" as const };
        }
        return { run, end: yield* endAbandoned(run, now - run.updated_at, yield* canRead) };
      }),
    );
    const corrected = yield* Effect.filter(
      Arr.filter(runs, (run) => run.status === "failed"),
      (run) =>
        Effect.flatMap(canRead, (inTime) => (inTime ? isCorrected(run) : Effect.succeed(false))),
    );
    const runsWith = (...kinds: ReadonlyArray<AbandonedEnd>) =>
      Arr.map(
        Arr.filter(ends, ({ end }) => kinds.includes(end)),
        ({ run }) => run,
      );
    const idsOf = Arr.map((run: SiteAuditRunRow) => run.id);
    const completed = idsOf(runsWith("completed"));
    const stopped = runsWith("completed", "failed", "wait");
    return {
      abandoned: idsOf(
        Arr.filter(stopped, (run) => completed.includes(run.id) || run.can_start === 0),
      ),
      completed: [...completed, ...idsOf(corrected)],
      failed: idsOf(runsWith("failed")),
      restart: Arr.map(runsWith("restart"), workflowStart),
    };
  });
