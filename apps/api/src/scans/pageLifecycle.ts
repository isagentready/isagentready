/**
 * The lifecycle of a page scan: the `page_scans` rows and the page documents.
 * It writes no row of a site scan, no ranking and no website.
 */
import { ScanDocumentError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import { PageScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { RunnerCrashed, RunnerNotReady } from "./errors.ts";
import { olderRunner, type ScanLifecycle } from "./lifecycle.ts";
import { pageCompletionOf, readablePageDocument } from "./pageDocument.ts";

export const pageLifecycle: ScanLifecycle<PageScanning | PageScanDocumentStore> = {
  status: (scanId) =>
    Effect.flatMap(PageScanning, (scanning) =>
      Effect.map(
        scanning.getScan(scanId),
        Option.map((scan) => scan.status),
      ),
    ),
  target: (scanId) =>
    Effect.flatMap(PageScanning, (scanning) =>
      Effect.map(
        scanning.getScanDetail(scanId),
        Option.map(({ scan, target }) => ({
          status: scan.status,
          url: `${target.origin}${target.path}`,
          methodologyVersion: scan.methodology_version,
        })),
      ),
    ),
  markRunning: (scanId) =>
    Effect.flatMap(PageScanning, (scanning) =>
      Effect.map(scanning.markRunning(scanId), Option.isSome),
    ),
  isRunning: (scanId) => Effect.flatMap(PageScanning, (scanning) => scanning.isRunning(scanId)),
  store: (scanId, answer) =>
    Effect.gen(function* () {
      if (answer._tag !== "PageCompleted") {
        // A container of the version before page scans drops the target and scans the site.
        // The rollout of the containers replaces it, so the workflow waits and tries again.
        return yield* new RunnerNotReady({ reason: olderRunner });
      }
      const scanning = yield* PageScanning;
      const store = yield* PageScanDocumentStore;
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail) || detail.value.scan.status !== "running") {
        return Option.none();
      }
      const document = readablePageDocument({
        detail: detail.value,
        result: answer.result,
        completedAt: yield* Clock.currentTimeMillis,
      });
      if (Option.isNone(document)) {
        // The store keeps the first document of a scan, so an unreadable one must not reach it.
        yield* Effect.logError("Page document is not readable").pipe(
          Effect.annotateLogs({ scanId }),
        );
        return yield* new RunnerCrashed({ reason: "the page result was not readable" });
      }
      return Option.some({
        document: yield* store.put(scanId, document.value),
        industry: null,
      });
    }),
  complete: (scanId, sha256) =>
    Effect.gen(function* () {
      const scanning = yield* PageScanning;
      const store = yield* PageScanDocumentStore;
      const completion = pageCompletionOf(yield* store.get(scanId, sha256));
      if (Option.isNone(completion)) {
        return yield* new ScanDocumentError({
          scanId,
          reason: "invalid",
          message: "the page document is not readable",
        });
      }
      yield* scanning.completeScan({ scanId, documentSha256: sha256, ...completion.value });
      // A step that runs again finds the page scan completed. A cancel finds it canceled.
      const scan = yield* scanning.getScan(scanId);
      return Option.isSome(scan) && scan.value.status === "completed";
    }),
  fail: (scanId, message) =>
    Effect.gen(function* () {
      const scanning = yield* PageScanning;
      const updated = yield* scanning.failScan(scanId, message);
      if (Option.isSome(updated)) {
        return true;
      }
      // A step that runs again after a lost D1 answer finds the page scan failed.
      // A canceled or completed scan keeps its own status.
      const scan = yield* scanning.getScan(scanId);
      return Option.isSome(scan) && scan.value.status === "failed";
    }),
};
