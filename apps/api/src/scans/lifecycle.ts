/**
 * The data of a scan as the scan workflow uses it. The steps of the workflow
 * (`pipeline.ts`) hold the order, the retries and the progress. A lifecycle
 * holds the reads and the writes of one kind of scan.
 */
import { type QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanRow } from "@isagentready/db/Rows";
import { ScanDocumentStore, type StoredDocument } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { PageScanResult, ScanResult } from "@isagentready/scan-runner/protocol";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { projectionBuilder } from "../reports/builder.ts";
import {
  buildScanDocument,
  completionOf,
  ScanDocument,
  storedCompletionOf,
  withPublicSnapshot,
} from "./document.ts";
import { RunnerCrashed, type RunnerNotReady } from "./errors.ts";

/** What a run step needs to know about its scan. */
interface LifecycleTarget {
  readonly status: ScanRow["status"];
  readonly url: string;
  readonly methodologyVersion: string | null;
}

/** The answer of the runner to a scan that completed. */
type RunnerAnswer =
  | { readonly _tag: "Completed"; readonly result: ScanResult }
  | { readonly _tag: "PageCompleted"; readonly result: PageScanResult };

/** The reason when a container of a version before page scans answers a page scan. */
export const olderRunner = "the runner does not know page scans";

/** The stored result of a run step. */
interface StoredRun {
  readonly document: StoredDocument;
  /** The industry of a site. The completion sets it as the website category. */
  readonly industry: string | null;
}

/**
 * The functions of one kind of scan. Each write is conditional: it changes a
 * scan only while the scan is active, so a step can run again.
 */
export interface ScanLifecycle<R> {
  readonly status: (
    scanId: string,
  ) => Effect.Effect<Option.Option<ScanRow["status"]>, QueryError, R>;
  readonly target: (scanId: string) => Effect.Effect<Option.Option<LifecycleTarget>, QueryError, R>;
  /** `false`: the scan is not startable. */
  readonly markRunning: (scanId: string) => Effect.Effect<boolean, QueryError, R>;
  readonly isRunning: (scanId: string) => Effect.Effect<boolean, QueryError, R>;
  /**
   * Stores the document of a running scan. `None`: the scan left the running
   * state. An answer for another kind of scan is a runner error.
   */
  readonly store: (
    scanId: string,
    answer: RunnerAnswer,
  ) => Effect.Effect<
    Option.Option<StoredRun>,
    QueryError | ScanDocumentError | RunnerNotReady | RunnerCrashed,
    R
  >;
  /** Completes the scan from its stored document. `false`: the scan is not completed. */
  readonly complete: (
    scanId: string,
    sha256: Uint8Array,
    industry: string | null,
  ) => Effect.Effect<boolean, QueryError | ScanDocumentError, R>;
  /** Fails the scan. `false`: the scan is not failed. */
  readonly fail: (scanId: string, message: string) => Effect.Effect<boolean, QueryError, R>;
}

type Document = typeof ScanDocument.Type;

/**
 * The document with the public snapshot of each locale. The snapshot reads
 * no benchmark rates. A document that the report builder cannot read keeps
 * no snapshot: the failure is the same on each try, so the scan completes
 * and the error goes to the log. Phoenix fails the job instead.
 */
const withSnapshot = (scanId: string, document: Document) =>
  Result.match(withPublicSnapshot(document, projectionBuilder), {
    onFailure: (error) =>
      Effect.as(
        Effect.logError("Public snapshot failed").pipe(
          Effect.annotateLogs({ scanId, error: error._tag }),
        ),
        document,
      ),
    onSuccess: Effect.succeed,
  });

/**
 * The completion with the canonical projection. The projection reads no
 * benchmark rates, so a replayed step computes the same rows. A document
 * that the report builder cannot read completes with its stored headline.
 */
const completionFor = (scanId: string, document: Document, sha256: Uint8Array) =>
  Result.match(completionOf(document, sha256, projectionBuilder), {
    onFailure: (error) =>
      Effect.as(
        Effect.logError("Canonical projection failed").pipe(
          Effect.annotateLogs({ scanId, error: error._tag }),
        ),
        storedCompletionOf(document, sha256),
      ),
    onSuccess: Effect.succeed,
  });

const decodeDocument = (scanId: string, value: unknown) =>
  Schema.decodeUnknownEffect(ScanDocument)(value).pipe(
    Effect.mapError(
      (error) => new ScanDocumentError({ scanId, reason: "invalid", message: error.message }),
    ),
  );

/** The lifecycle of a site scan: the `scans` rows and the ranking projection of the website. */
export const siteLifecycle: ScanLifecycle<Scanning | ScanDocumentStore> = {
  status: (scanId) =>
    Effect.flatMap(Scanning, (scanning) =>
      Effect.map(
        scanning.getScan(scanId),
        Option.map((scan) => scan.status),
      ),
    ),
  target: (scanId) =>
    Effect.flatMap(Scanning, (scanning) =>
      Effect.map(
        scanning.getScanDetail(scanId),
        Option.map(({ scan, website }) => ({
          status: scan.status,
          url: website.url,
          methodologyVersion: scan.methodology_version,
        })),
      ),
    ),
  markRunning: (scanId) =>
    Effect.flatMap(Scanning, (scanning) => Effect.map(scanning.markRunning(scanId), Option.isSome)),
  isRunning: (scanId) => Effect.flatMap(Scanning, (scanning) => scanning.isRunning(scanId)),
  store: (scanId, answer) =>
    Effect.gen(function* () {
      if (answer._tag !== "Completed") {
        return yield* new RunnerCrashed({ reason: "the runner scanned a page, not the site" });
      }
      const { result } = answer;
      const scanning = yield* Scanning;
      const store = yield* ScanDocumentStore;
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail) || detail.value.scan.status !== "running") {
        return Option.none();
      }
      const document = yield* withSnapshot(
        scanId,
        buildScanDocument({
          scan: detail.value.scan,
          website: detail.value.website,
          result,
          completedAt: yield* Clock.currentTimeMillis,
        }),
      );
      return Option.some({
        document: yield* store.put(scanId, document),
        industry: result.scores.industry,
      });
    }),
  complete: (scanId, sha256, industry) =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const store = yield* ScanDocumentStore;
      const document = yield* decodeDocument(scanId, yield* store.get(scanId, sha256));
      yield* scanning.completeScan(yield* completionFor(scanId, document, sha256));
      // A step that runs again finds the scan completed: the work after the
      // batch runs again too. Each part of it can run two times. A cancel
      // finds the scan canceled.
      const detail = yield* scanning.getScanDetail(scanId);
      if (Option.isNone(detail) || detail.value.scan.status !== "completed") {
        return false;
      }
      const { website } = detail.value;
      if (industry !== null && website.category === null) {
        yield* scanning.updateWebsiteCategory(website.id, industry);
      }
      yield* scanning.touchWebsite(website.id);
      return true;
    }),
  fail: (scanId, message) =>
    Effect.gen(function* () {
      const scanning = yield* Scanning;
      const updated = yield* scanning.failScan(scanId, message);
      if (Option.isSome(updated)) {
        return true;
      }
      // A step that runs again after a lost D1 answer finds the scan failed.
      // A canceled or completed scan keeps its own status.
      const scan = yield* scanning.getScan(scanId);
      return Option.isSome(scan) && scan.value.status === "failed";
    }),
};
