/** The end of a page scan in a test, without the workflow and the scan runner. */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { PageScanning } from "@isagentready/db/PageScanning";
import { PageScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { pageCompletionOf, readablePageDocument } from "../../src/scans/pageDocument.ts";
import { pageResult } from "./pageResult.ts";

/** Completes a page scan with the result of a real scan of a page in memory. */
export const completePageScan = (
  scanId: string,
  pageStatus = 200,
): Effect.Effect<void, QueryError | ScanDocumentError, PageScanning | PageScanDocumentStore> =>
  Effect.gen(function* () {
    const pageScanning = yield* PageScanning;
    yield* pageScanning.markRunning(scanId);
    const detail = Option.getOrThrow(yield* pageScanning.getScanDetail(scanId));
    const document = Option.getOrThrow(
      readablePageDocument({
        detail,
        result: yield* pageResult(`${detail.target.origin}${detail.target.path}`, pageStatus),
        completedAt: yield* Clock.currentTimeMillis,
      }),
    );
    const { sha256 } = yield* (yield* PageScanDocumentStore).put(scanId, document);
    const { completedAt, result } = Option.getOrThrow(pageCompletionOf(document));
    yield* pageScanning.completeScan({ scanId, result, completedAt, documentSha256: sha256 });
  });

/** Completes a page scan whose document is not in the store. */
export const completeWithoutDocument = (
  scanId: string,
): Effect.Effect<void, QueryError, PageScanning> =>
  Effect.flatMap(PageScanning, (pageScanning) =>
    pageScanning.completeScan({
      scanId,
      result: { outcome: "scored", pageScore: 80 },
      documentSha256: new Uint8Array(32),
    }),
  );
