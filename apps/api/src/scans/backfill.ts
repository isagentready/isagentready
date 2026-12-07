import { type QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { type ProjectionCandidate, Scanning } from "@isagentready/db/Scanning";
import { isContractV4Scan } from "@isagentready/report/generation";
import { decodeStoredScan } from "@isagentready/report/stored-scan";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { projectionBuilder } from "../reports/builder.ts";
import { rankingProjection } from "./document.ts";

const readProjection = (candidate: ProjectionCandidate) =>
  Effect.gen(function* () {
    const store = yield* ScanDocumentStore;
    const raw = yield* store.get(candidate.id, candidate.document_sha256);
    const decoded = decodeStoredScan(raw);
    if (Result.isSuccess(decoded)) {
      const scan = decoded.success;
      if (scan.id === candidate.id && scan.status === "completed" && isContractV4Scan(scan)) {
        const projection = rankingProjection(scan, candidate.domain, projectionBuilder);
        if (Result.isSuccess(projection)) return projection.success;
      }
    }
    return yield* new ScanDocumentError({
      scanId: candidate.id,
      reason: "invalid",
      message: "Invalid ranking document",
    });
  });

/** One scheduled batch. A failed document stays eligible after the retry time. */
export const backfillRankingHeadlines = (
  limit?: number,
): Effect.Effect<number, QueryError, Scanning | ScanDocumentStore> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const candidates = yield* scanning.dueRankingHeadlines(limit);
    let writes = 0;
    for (const candidate of candidates) {
      const projection = yield* Effect.result(readProjection(candidate));
      if (Result.isFailure(projection)) {
        const now = yield* Clock.currentTimeMillis;
        const delay = projection.failure.reason === "storage" ? 300_000 : 86_400_000;
        yield* scanning.deferRankingHeadline(candidate, now + delay);
        yield* Effect.logWarning("Ranking document unavailable").pipe(
          Effect.annotateLogs({ scanId: candidate.id, reason: projection.failure.reason }),
        );
      } else if (yield* scanning.updateProjection(candidate, projection.success)) {
        writes++;
      }
    }
    return writes;
  });
