/**
 * Runner results and completed scans for the tests of the scan pipeline and
 * the scan reports.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import type { ScanResult } from "@isagentready/scan-runner/protocol";
import type { CategoryResult } from "@isagentready/scanner/checkpoint";
import { currentMethodologyVersion as methodologyVersion } from "@isagentready/scanner/current-version";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import { projectionBuilder } from "../../src/reports/builder.ts";
import { buildScanDocument, completionOf, withPublicSnapshot } from "../../src/scans/document.ts";
import {
  type InitiationError,
  initiateScans,
  type ScanWorkflows,
} from "../../src/scans/initiation.ts";
import type { ProgressSink } from "../../src/scans/pipeline.ts";
import type { ScanQuota } from "../../src/scans/quota.ts";
import { defaultScanLimits } from "../../src/scans/quota.ts";

const CATEGORIES = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
] as const;

/** The checkpoint ids of one evidence category under the current methodology. */
const activeScannerCheckpointIds = (category: string): ReadonlyArray<string> =>
  Arr.flatMap(version202701.checkpoints, (rule) => (rule.evidence === category ? [rule.id] : []));

/**
 * A result with every active checkpoint of the current methodology. Each
 * checkpoint passes, except the ids of `failing`, which fail with a
 * recommendation.
 */
export const completeResult = (failing: ReadonlyArray<string> = []): ScanResult => {
  const categories = Arr.map(CATEGORIES, (id): CategoryResult => {
    const ids = activeScannerCheckpointIds(id);
    const checkpoints = Arr.map(ids, (checkpointId) =>
      Arr.contains(failing, checkpointId)
        ? {
            id: checkpointId,
            name: checkpointId,
            status: "fail" as const,
            score: 0,
            max_score: 10,
            details: "Missing on %{host}.",
            details_bindings: { host: "site.example.com" },
            recommendation: "Add it.",
            code_example: "example",
          }
        : {
            id: checkpointId,
            name: checkpointId,
            status: "pass" as const,
            score: 10,
            max_score: 10,
            details: "Passed.",
          },
    );
    const score = Arr.reduce(checkpoints, 0, (sum, checkpoint) => sum + checkpoint.score);
    return { category: id, score, max_score: ids.length * 10, checkpoints };
  });
  return {
    categories,
    surfaces: ["website"],
    training_exposure: null,
    waf_info: { detected: false },
    methodology_version: methodologyVersion,
    page_status: 200,
    final_url: "https://site.example.com/",
    scores: {
      overall_score: 100,
      letter_grade: "A",
      stable_core_score: 100,
      score_components: { stable_core: { score: 100, max_score: 100, complete: true } },
      profile_results: {},
      industry: null,
      category_weights: {},
      checkpoint_roles: Record.fromEntries(
        Arr.flatMap(categories, (entry) =>
          Arr.map(entry.checkpoints, (checkpoint) => [
            checkpoint.id,
            {
              evidence_tier: "standard" as const,
              score_role: "core" as const,
              profile_applicability: [],
              surface_applicability: [],
            },
          ]),
        ),
      ),
    },
  };
};

/**
 * A completed scan of `domain`, as the workflow stores it: the document
 * with its snapshot in R2, then the completion in D1. Returns the scan id.
 */
export const completedWorkflowScan = (
  domain: string,
  result: ScanResult,
): Effect.Effect<
  string,
  InitiationError | QueryError | ScanDocumentError,
  | Scanning
  | ScanDocumentStore
  | ScanQuota
  | ScanWorkflows
  | ProgressSink
  | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const initiated = yield* initiateScans(
      [domain],
      { kind: "ip", ip: "192.0.2.50" },
      { limits: defaultScanLimits, startGraceMs: 60_000 },
    );
    const scanId = initiated.scans[0]?.scan.id ?? "";
    const scanning = yield* Scanning;
    yield* scanning.markRunning(scanId);
    const detail = Option.getOrThrow(yield* scanning.getScanDetail(scanId));
    const document = Result.getOrThrow(
      withPublicSnapshot(
        buildScanDocument({
          scan: detail.scan,
          website: detail.website,
          result,
          completedAt: detail.scan.updated_at + 1_500,
        }),
        projectionBuilder,
      ),
    );
    const store = yield* ScanDocumentStore;
    const stored = yield* store.put(scanId, document);
    yield* scanning.completeScan(
      Result.getOrThrow(completionOf(document, stored.sha256, projectionBuilder)),
    );
    return scanId;
  });
