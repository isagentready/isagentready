/**
 * The report workflow: one PDF for one report request. Replaces the Oban
 * `ReportJob` and `ReportGenerator.generate/2`.
 *
 * | Step | Work | Why a second run is safe |
 * | --- | --- | --- |
 * | `load` | Read the request, the scan and an existing report. | Read only. |
 * | `gate/<n>` | A slot of the render gate (at most `capacity` sessions, `dailyBudget` renders a day). | A holder with a slot renews it. |
 * | `render` | Render the HTML, print it, store the PDF create-only. | The key comes from the request, so a second run finds the object and does not render. |
 * | `release` | Free the slot. | A release of a free slot changes nothing. |
 * | `complete` | One D1 batch: the report row and the completed request. | The unique index of `(scan_id, lead_id)` and the status condition. |
 * | `notify` | Queue the report-ready e-mail. | The outbox accepts the first ready event for the request. |
 */
import { DatabaseError, LimitExceeded, ScanDocumentError } from "@isagentready/db/Errors";
import type { ReportFailureReason } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { reportFonts } from "@isagentready/rendering/fonts";
import { isPdf, reportObjectKey, sha256Hex } from "@isagentready/rendering/keys";
import { reportHtml } from "@isagentready/rendering/report-html";
import { reportHtmlV4 } from "@isagentready/rendering/report-v4";
import { reportModel } from "@isagentready/rendering/report-model";
import type { ReportSite } from "@isagentready/rendering/report-v4-model";
import type { RenderLocale } from "@isagentready/rendering/texts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { Activity, DurableClock, Workflow, type WorkflowEngine } from "effect/workflow";
import type { GatePolicy } from "./gate.ts";
import {
  PdfPrinter,
  RenderBucket,
  RenderFailed,
  RenderSlots,
  RenderStorageFailed,
} from "./services.ts";
import { ReportDeliveryFailed, ReportMailer } from "../scanPage/services.ts";
import { withInfraRetry } from "../workflow/steps.ts";
import { v3CategoryHeadline } from "./siteHeadline.ts";
import { type LoadedReport, loadReport } from "./storedReport.ts";
import { renderLocale, renderTexts } from "./texts.ts";

export interface ReportSettings {
  /** Browser sessions at the same time. */
  readonly capacity: number;
  /** PDF renders of one UTC day. */
  readonly dailyBudget: number;
  /** The longest render: the CDP calls from the session start to the last byte. */
  readonly renderTimeoutMs: number;
  /** A PDF over this size is an error, not a report. */
  readonly maxPdfBytes: number;
  /** The wait between two questions for a slot. */
  readonly gatePollMs: number;
  /** The questions for a slot before the request gives up. */
  readonly maxGateTicks: number;
  /** The first wait before a failed render runs again. The wait doubles. */
  readonly renderRetryMs: number;
}

const defaultReportSettings: ReportSettings = {
  capacity: 2,
  dailyBudget: 500,
  renderTimeoutMs: 45_000,
  maxPdfBytes: 10 * 1024 * 1024,
  gatePollMs: 10_000,
  maxGateTicks: 90,
  renderRetryMs: 5_000,
};

export const ReportConfig = Context.Reference<ReportSettings>("@isagentready/api/ReportConfig", {
  defaultValue: () => defaultReportSettings,
});

/** The attempts of the render step: the first and two retries. */
const RENDER_ATTEMPTS = 3;

/**
 * The lease of a render slot covers each attempt of the render step at its
 * time limit, the waits between the attempts and a margin. A shorter lease
 * would free the slot while a retry still holds its browser session.
 */
export const gatePolicy = (settings: ReportSettings): GatePolicy => ({
  capacity: settings.capacity,
  leaseMs:
    RENDER_ATTEMPTS * settings.renderTimeoutMs +
    (2 ** (RENDER_ATTEMPTS - 1) - 1) * settings.renderRetryMs +
    30_000,
  dailyBudget: settings.dailyBudget,
});

const InfraError = Schema.Union([
  DatabaseError,
  LimitExceeded,
  ScanDocumentError,
  RenderStorageFailed,
]);

/**
 * Derives the workflow idempotency key. Attempt 1 and omitted attempts keep the
 * plain `requestId` so in-flight runs started before attempt tracking stay on
 * the same key.
 */
export const reportWorkflowKey = ({
  requestId,
  attempt,
}: {
  readonly requestId: string;
  readonly attempt?: number | undefined;
}): string => (attempt === undefined || attempt === 1 ? requestId : `${requestId}:${attempt}`);

export const ReportWorkflow = Workflow.make("Report", {
  payload: {
    requestId: Schema.String,
    attempt: Schema.optionalKey(Schema.Int),
  },
  success: Schema.Void,
  error: Schema.Union([InfraError, ReportDeliveryFailed]),
  idempotencyKey: reportWorkflowKey,
});

const LoadOutcome = Schema.Union([
  Schema.TaggedStruct("Skip", { reason: Schema.String }),
  Schema.TaggedStruct("Reuse", {
    filePath: Schema.String,
    fileSizeBytes: Schema.NullOr(Schema.Int),
  }),
  Schema.TaggedStruct("Render", {
    scanId: Schema.String,
    domain: Schema.String,
    locale: Schema.String,
    key: Schema.String,
    requestedAt: Schema.Int,
    // Optional: a workflow that loaded its request before this field existed
    // replays the stored result without it, and renders for IsAgentReady.
    site: Schema.optionalKey(Schema.Literals(["isagentready", "webmcpaudit"])),
  }),
]);
type LoadOutcome = typeof LoadOutcome.Type;
type RenderJob = Extract<LoadOutcome, { readonly _tag: "Render" }>;

const RenderOutcome = Schema.Union([
  Schema.TaggedStruct("Stored", { filePath: Schema.String, fileSizeBytes: Schema.Int }),
  /** The scan has no readable document: nothing to render. */
  Schema.TaggedStruct("NoReport", {}),
]);

const GateOutcome = Schema.Union([
  Schema.TaggedStruct("Granted", {}),
  Schema.TaggedStruct("Busy", { retryAfterMs: Schema.Finite }),
  Schema.TaggedStruct("OverBudget", { retryAfterMs: Schema.Finite }),
]);

/**
 * The HTML of the PDF report of a loaded scan on a site. The headline is
 * the headline of the scan page of that site. The printer turns the HTML
 * into the PDF.
 */
export const reportDocumentHtml = (
  loaded: LoadedReport,
  options: {
    readonly locale: RenderLocale;
    readonly generatedAt: string;
    readonly site: ReportSite;
  },
): string => {
  const render = {
    texts: renderTexts(options.locale),
    fonts: reportFonts,
    generatedAt: options.generatedAt,
  };
  const { report, scan } = loaded;
  return report.schema_version === "4"
    ? reportHtmlV4(report, render, options.site)
    : reportHtml({
        ...render,
        model: reportModel(
          report,
          scan,
          v3CategoryHeadline(scan, report, options.site, render.texts),
        ),
      });
};

/** `ReportJob.perform/1`: skip a missing, completed, or superseded request, or reuse an existing report. */
const loadStep = (requestId: string, expectedAttempt: number) =>
  Activity.make({
    name: "load",
    success: LoadOutcome,
    error: InfraError,
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const request = yield* scanning.getReportRequest(requestId);
      if (Option.isNone(request)) {
        return { _tag: "Skip" as const, reason: "missing_request" };
      }
      if (request.value.status === "completed") {
        return { _tag: "Skip" as const, reason: "completed" };
      }
      if (request.value.attempt !== expectedAttempt) {
        return { _tag: "Skip" as const, reason: "attempt_replaced" };
      }
      const detail = yield* scanning.getScanDetail(request.value.scan_id);
      if (Option.isNone(detail) || detail.value.scan.status !== "completed") {
        return { _tag: "Skip" as const, reason: "scan_not_completed" };
      }
      const existing = yield* scanning.getReportForScanAndLead(
        request.value.scan_id,
        request.value.lead_id,
      );
      if (Option.isSome(existing)) {
        return {
          _tag: "Reuse" as const,
          filePath: existing.value.file_path,
          fileSizeBytes: existing.value.file_size_bytes,
        };
      }
      return {
        _tag: "Render" as const,
        scanId: request.value.scan_id,
        domain: detail.value.website.domain,
        locale: renderLocale(request.value.locale),
        key: reportObjectKey(requestId, request.value.inserted_at),
        requestedAt: request.value.inserted_at,
        site: request.value.site,
      };
    }),
  });

const gateStep = (requestId: string, tick: number) =>
  Activity.make({
    name: `gate/${tick}`,
    success: GateOutcome,
    execute: Effect.flatMap(Effect.service(RenderSlots), (slots) => slots.acquire(requestId)),
  });

const releaseStep = (requestId: string) =>
  Activity.make({
    name: "release",
    execute: Effect.flatMap(Effect.service(RenderSlots), (slots) => slots.release(requestId)),
  });

/**
 * Renders and stores the PDF, unless the object exists. The render runs
 * inside the time limit; a failure keeps no partial object.
 */
const renderStep = (requestId: string, job: RenderJob) =>
  Activity.make({
    name: "render",
    success: RenderOutcome,
    error: Schema.Union([InfraError, RenderFailed]),
    execute: Effect.gen(function* () {
      const bucket = yield* RenderBucket;
      const settings = yield* ReportConfig;
      const existing = yield* bucket.head(job.key);
      if (Option.isSome(existing)) {
        return { _tag: "Stored" as const, filePath: job.key, fileSizeBytes: existing.value.size };
      }
      const loaded = yield* loadReport(job.scanId, job.domain, {
        locale: renderLocale(job.locale),
      });
      if (Option.isNone(loaded)) {
        return { _tag: "NoReport" as const };
      }
      const html = reportDocumentHtml(loaded.value, {
        locale: renderLocale(job.locale),
        generatedAt: DateTime.formatIso(DateTime.makeUnsafe(job.requestedAt)),
        site: job.site ?? "isagentready",
      });
      const printer = yield* PdfPrinter;
      const printed = yield* printer.print(html).pipe(
        Effect.timeoutOrElse({
          duration: settings.renderTimeoutMs,
          orElse: () => Effect.fail(new RenderFailed({ reason: "render timeout" })),
        }),
      );
      if (!isPdf(printed.pdf) || printed.pdf.length > settings.maxPdfBytes) {
        return yield* new RenderFailed({ reason: "the browser returned no valid PDF" });
      }
      if (printed.blockedRequests > 0) {
        yield* Effect.logWarning("Report render tried a request").pipe(
          Effect.annotateLogs({ requestId, blockedRequests: printed.blockedRequests }),
        );
      }
      const sha256 = yield* sha256Hex(printed.pdf);
      yield* bucket.create(job.key, printed.pdf, { contentType: "application/pdf", sha256 });
      const stored = yield* bucket.head(job.key);
      return {
        _tag: "Stored" as const,
        filePath: job.key,
        fileSizeBytes: Option.match(stored, {
          onNone: () => printed.pdf.length,
          onSome: (head) => head.size,
        }),
      };
    }),
  });

const failStep = (requestId: string, attempt: number, reason: ReportFailureReason) =>
  Activity.make({
    name: `fail/${reason}`,
    success: Schema.Boolean,
    error: InfraError,
    execute: Effect.flatMap(Effect.service(Scanning), (scanning) =>
      scanning.failReportRequest(requestId, attempt, reason),
    ),
  });

const completeStep = (
  requestId: string,
  artifact: { readonly filePath: string; readonly fileSizeBytes: number | null },
) =>
  Activity.make({
    name: "complete",
    success: Schema.NullOr(
      Schema.Struct({ reportId: Schema.String, leadId: Schema.String, locale: Schema.String }),
    ),
    error: InfraError,
    execute: Effect.gen(function* () {
      const scanning = yield* Scanning;
      const completed = yield* scanning.completeReportRequest(requestId, artifact);
      return Option.match(completed, {
        onNone: () => null,
        onSome: ({ request, report }) => ({
          reportId: report.id,
          leadId: request.lead_id,
          locale: request.locale,
        }),
      });
    }),
  });

const notifyStep = (
  requestId: string,
  completed: { readonly reportId: string; readonly leadId: string; readonly locale: string },
) =>
  Activity.make({
    name: "notify",
    execute: Effect.gen(function* () {
      const mailer = yield* ReportMailer;
      yield* mailer.send({
        kind: "ready",
        requestId,
        leadId: completed.leadId,
        locale: completed.locale,
      });
    }),
    error: ReportDeliveryFailed,
  }).pipe(
    Activity.retry({
      name: "notify/retry",
      times: 4,
      schedule: Schedule.exponential("2 seconds"),
      while: (error) => error.reason === "queue_unavailable",
    }),
  );

type GateResult = "Granted" | "GiveUp";

/** Waits for a render slot. Over the daily budget, the request waits for the next UTC day. */
const waitForSlot = (requestId: string) =>
  Effect.gen(function* () {
    const settings = yield* ReportConfig;
    for (let tick = 0; tick < settings.maxGateTicks; tick += 1) {
      const decision = yield* gateStep(requestId, tick);
      if (decision._tag === "Granted") {
        return "Granted" satisfies GateResult;
      }
      yield* DurableClock.sleep({
        name: `gate-wait/${tick}`,
        duration: decision._tag === "Busy" ? settings.gatePollMs : decision.retryAfterMs + 60_000,
        inMemoryThreshold: 0,
      });
    }
    return "GiveUp" satisfies GateResult;
  });

/** The body of the report workflow. */
export const reportPipeline = ({
  requestId,
  attempt,
}: {
  readonly requestId: string;
  readonly attempt?: number | undefined;
}): Effect.Effect<
  void,
  DatabaseError | LimitExceeded | ScanDocumentError | RenderStorageFailed | ReportDeliveryFailed,
  | Scanning
  | ScanDocumentStore
  | RenderBucket
  | PdfPrinter
  | RenderSlots
  | ReportMailer
  | WorkflowEngine.WorkflowEngine
  | WorkflowEngine.WorkflowInstance
> => {
  const expectedAttempt = attempt ?? 1;
  return Effect.gen(function* () {
    const load = yield* withInfraRetry(loadStep(requestId, expectedAttempt), "load/retry");
    if (load._tag === "Skip") {
      yield* Effect.logInfo("Report skipped").pipe(
        Effect.annotateLogs({ requestId, attempt: expectedAttempt, reason: load.reason }),
      );
      return;
    }
    let artifact: { readonly filePath: string; readonly fileSizeBytes: number | null } =
      load._tag === "Reuse"
        ? { filePath: load.filePath, fileSizeBytes: load.fileSizeBytes }
        : { filePath: load.key, fileSizeBytes: null };
    if (load._tag === "Render") {
      if ((yield* waitForSlot(requestId)) === "GiveUp") {
        yield* withInfraRetry(
          failStep(requestId, expectedAttempt, "no_slot"),
          "fail/no_slot/retry",
        );
        yield* Effect.logError("Report render found no slot").pipe(
          Effect.annotateLogs({ requestId, attempt: expectedAttempt }),
        );
        return;
      }
      const rendered = yield* Effect.result(
        Activity.retry(renderStep(requestId, load), {
          name: "render/retry",
          schedule: Schedule.exponential((yield* ReportConfig).renderRetryMs),
          times: RENDER_ATTEMPTS - 1,
        }),
      ).pipe(
        // A defect skips the steps below, so it frees the slot first.
        Effect.tapDefect(() => releaseStep(requestId)),
      );
      yield* releaseStep(requestId);
      if (rendered._tag === "Failure") {
        if (rendered.failure._tag === "@isagentready/api/RenderFailed") {
          yield* withInfraRetry(
            failStep(requestId, expectedAttempt, "render_failed"),
            "fail/render_failed/retry",
          );
          yield* Effect.logError("Report render failed").pipe(
            Effect.annotateLogs({
              requestId,
              attempt: expectedAttempt,
              reason: rendered.failure.reason,
            }),
          );
          return;
        }
        return yield* rendered.failure;
      }
      if (rendered.success._tag === "NoReport") {
        yield* withInfraRetry(
          failStep(requestId, expectedAttempt, "no_report"),
          "fail/no_report/retry",
        );
        yield* Effect.logError("Report has no readable scan").pipe(
          Effect.annotateLogs({ requestId, attempt: expectedAttempt }),
        );
        return;
      }
      artifact = {
        filePath: rendered.success.filePath,
        fileSizeBytes: rendered.success.fileSizeBytes,
      };
    }
    const completed = yield* withInfraRetry(completeStep(requestId, artifact), "complete/retry");
    if (completed !== null) {
      yield* notifyStep(requestId, completed);
    }
  }).pipe(
    Effect.tapError((error) =>
      Effect.flatMap(Effect.service(Scanning), (scanning) =>
        scanning.failReportRequest(requestId, expectedAttempt, "workflow_failed"),
      ).pipe(
        Effect.tapError((recordError) =>
          Effect.logError("Could not record report failure").pipe(
            Effect.annotateLogs({
              requestId,
              attempt: expectedAttempt,
              reason: "workflow_failed",
              errorKind: error._tag,
              recordErrorKind: recordError._tag,
            }),
          ),
        ),
        Effect.ignore,
      ),
    ),
  );
};
