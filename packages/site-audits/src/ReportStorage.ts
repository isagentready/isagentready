/**
 * The stored audit reports in R2: `site-audits/<run id>/<generation>.json`,
 * gzip. Each generation has its own object. Two racing last steps of an attempt
 * keep one report and one digest, and a later attempt replaces the report of an
 * earlier one (`putReportObject`).
 */
import { ScanDocumentError } from "@isagentready/db/Errors";
import { DocumentBucket } from "@isagentready/db/ScanDocumentStore";
import { putReportObject, readOwnReport, readReportText, reportKey } from "./ReportObjects.ts";
import { decodeReportText } from "./ReportWire.ts";
import type { AuditReport } from "./Report.ts";
import { ReportStore } from "./Runs.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";

/**
 * `ReportStore` on R2. An R2 failure gets three more tries. A write that still
 * fails is a defect: the workflow stops, and the rescue pass starts the run
 * again or ends it. A read with its tries takes 30 seconds at most, because the
 * rescue pass reads the reports one after another.
 */
export const reportStoreLayer: Layer.Layer<ReportStore, never, DocumentBucket> = Layer.effect(
  ReportStore,
  Effect.map(Effect.service(DocumentBucket), (bucket) =>
    ReportStore.of({
      putOnce: (runId, claim, report) =>
        putReportObject(bucket, runId, claim, report).pipe(
          Effect.retry({ schedule: Schedule.exponential("1 second"), times: 3 }),
          Effect.orDie,
        ),
      readOwn: (runId, claim) =>
        readOwnReport(bucket, runId, claim).pipe(
          Effect.retry({ schedule: Schedule.exponential("1 second"), times: 3 }),
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () =>
              Effect.fail(
                new ScanDocumentError({ scanId: runId, reason: "storage", message: "timeout" }),
              ),
          }),
        ),
    }),
  ),
);

/** Reads the stored report of a run generation. */
export class AuditReports extends Context.Service<
  AuditReports,
  {
    readonly read: (
      runId: string,
      generation: number,
    ) => Effect.Effect<Option.Option<AuditReport>, ScanDocumentError>;
  }
>()("@isagentready/site-audits/AuditReports") {}

export const auditReportsLayer: Layer.Layer<AuditReports, never, DocumentBucket> = Layer.effect(
  AuditReports,
  Effect.map(Effect.service(DocumentBucket), (bucket) =>
    AuditReports.of({
      read: (runId, generation) =>
        Effect.map(readReportText(bucket, reportKey(runId, generation)), (text) =>
          Option.flatMap(text, decodeReportText),
        ),
    }),
  ),
);
