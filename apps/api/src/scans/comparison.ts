/**
 * The public website comparison. Port of `Isagentready.Scanning.Comparison.fetch_or_start/3`:
 * it starts the scans that are missing and returns a ready comparison when
 * both scans are complete, else the running state.
 *
 * The two scans count against the scan quota of the client, as two scans
 * of `POST /api/v1/scan` do. The comparison itself is `buildComparison` of
 * `packages/report`.
 */
import type { QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import type { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import type { Scanning } from "@isagentready/db/Scanning";
import { buildComparison } from "@isagentready/report/diff";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { loadReadableScan, reportBuilder } from "../reports/builder.ts";
import {
  type InitiatedScan,
  type InitiationError,
  type InitiationSettings,
  initiateScans,
  type ScanWorkflows,
} from "./initiation.ts";
import type { ProgressSink } from "./pipeline.ts";
import type { ScanActor, ScanQuota } from "./quota.ts";
import { scanTarget } from "./target.ts";

/** The comparison cannot start: the message is for the client. */
interface ComparisonRefused {
  readonly _tag: "Refused";
  readonly message: string;
}

export type ComparisonOutcome =
  | { readonly _tag: "Ready"; readonly comparison: unknown }
  | { readonly _tag: "Running"; readonly state: Readonly<Record<string, unknown>> }
  | { readonly _tag: "Unavailable" }
  | ComparisonRefused;

const refused = (message: string): ComparisonOutcome => ({ _tag: "Refused", message });

/** `normalize_pair/2`: two valid and different domains. */
const domainsOf = (
  urlA: string,
  urlB: string,
): { readonly ok: true; readonly a: string; readonly b: string } | ComparisonRefused => {
  const a = scanTarget(urlA);
  if (!a.ok) {
    return { _tag: "Refused", message: a.message };
  }
  const b = scanTarget(urlB);
  if (!b.ok) {
    return { _tag: "Refused", message: b.message };
  }
  return a.domain === b.domain
    ? { _tag: "Refused", message: "Enter two different websites." }
    : { ok: true, a: a.domain, b: b.domain };
};

const scanState = (domain: string, initiated: InitiatedScan) => ({
  domain,
  status: initiated.scan.status,
  scan_id: initiated.scan.id,
});

/** `fetch_or_start/3`. A completed scan without a readable document is a defect. */
export const fetchOrStartComparison = (
  urlA: string,
  urlB: string,
  actor: ScanActor,
  settings: InitiationSettings,
): Effect.Effect<
  ComparisonOutcome,
  InitiationError | QueryError | ScanDocumentError,
  | Scanning
  | ScanDocumentStore
  | Benchmarks
  | ScanQuota
  | ScanWorkflows
  | ProgressSink
  | SecureRandom.SecureRandom
> =>
  Effect.gen(function* () {
    const domains = domainsOf(urlA, urlB);
    if (!("ok" in domains)) {
      return refused(domains.message);
    }
    const initiated = yield* initiateScans([urlA, urlB], actor, settings);
    const [left, right] = initiated.scans;
    if (left === undefined || right === undefined) {
      return yield* Effect.die("The initiation returned fewer than two scans.");
    }
    if (left.scan.status !== "completed" || right.scan.status !== "completed") {
      return {
        _tag: "Running",
        state: {
          state: "running",
          left: scanState(domains.a, left),
          right: scanState(domains.b, right),
        },
      } as const;
    }
    const leftScan = yield* loadReadableScan(left.scan.id);
    const rightScan = yield* loadReadableScan(right.scan.id);
    if (Option.isNone(leftScan) || Option.isNone(rightScan)) {
      yield* Effect.logError("Completed scan of a comparison without a document").pipe(
        Effect.annotateLogs({ left: left.scan.id, right: right.scan.id }),
      );
      return { _tag: "Unavailable" } as const;
    }
    const builder = yield* reportBuilder;
    return {
      _tag: "Ready",
      comparison: buildComparison(
        builder,
        { scan: leftScan.value.scan, domain: left.website.domain },
        { scan: rightScan.value.scan, domain: right.website.domain },
      ),
    } as const;
  });
