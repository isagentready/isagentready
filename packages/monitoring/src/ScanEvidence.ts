/**
 * The evidence of one scan for the evaluator: the scan row from D1 and, for
 * a completed scan, the checkpoints and scores of its R2 document. The
 * document is validated with a schema and size limits before use.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type QueryError, ScanDocumentError } from "@isagentready/db/Errors";
import type { ScanRow } from "@isagentready/db/Rows";
import { ScanDocumentStore } from "@isagentready/db/ScanDocumentStore";
import { Scanning } from "@isagentready/db/Scanning";
import { type NotFound, orNotFound } from "./Errors.ts";
import type { EvaluatedCheckpoint, EvaluatedScan } from "./Evaluator.ts";

const Text = (maximum: number) => Schema.String.check(Schema.isMaxLength(maximum));

const DocumentCheckpoint = Schema.Struct({
  checkpoint_id: Text(64),
  status: Text(16),
  name: Schema.optional(Schema.NullOr(Text(512))),
  why: Schema.optional(Schema.NullOr(Text(8192))),
  recommendation: Schema.optional(Schema.NullOr(Text(8192))),
});

const ScanDocument = Schema.Struct({
  scan: Schema.Struct({
    rule_revision: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    score_components: Schema.optional(Schema.Unknown),
    profile_results: Schema.optional(Schema.Unknown),
  }),
  categories: Schema.Array(
    Schema.Struct({
      category: Schema.optional(Text(64)),
      checkpoints: Schema.Array(DocumentCheckpoint).check(Schema.isMaxLength(256)),
    }),
  ).check(Schema.isMaxLength(16)),
});

const decodeDocument = Schema.decodeUnknownOption(ScanDocument);

const rowEvidence = (scan: ScanRow): EvaluatedScan => ({
  id: scan.id,
  status: scan.status,
  methodologyVersion: scan.methodology_version,
  overallScore: scan.overall_score,
  scoreComponents:
    scan.stable_core_score === null ? null : { stable_core: { score: scan.stable_core_score } },
  profileResults: null,
  checkpoints: [],
});

/** The evidence of a scan. A completed scan reads its document. */
export const loadScanEvidence = (
  scanId: string,
): Effect.Effect<
  EvaluatedScan,
  NotFound | QueryError | ScanDocumentError,
  Scanning | ScanDocumentStore
> =>
  Effect.gen(function* () {
    const scanning = yield* Scanning;
    const scan = yield* orNotFound(scanning.getScan(scanId));
    if (scan.status !== "completed" || scan.document_sha256 === null) {
      return rowEvidence(scan);
    }
    const store = yield* ScanDocumentStore;
    const document = decodeDocument(yield* store.get(scan.id, scan.document_sha256));
    if (document._tag === "None") {
      // A document out of shape must not read as "every checkpoint missing".
      return yield* new ScanDocumentError({
        scanId: scan.id,
        reason: "invalid",
        message: "the scan document does not match the evidence schema",
      });
    }
    const checkpoints: ReadonlyArray<EvaluatedCheckpoint> = Arr.flatMap(
      document.value.categories,
      (category) =>
        Arr.map(category.checkpoints, (checkpoint) => ({
          checkpointId: checkpoint.checkpoint_id,
          category: category.category,
          status: checkpoint.status,
          name: checkpoint.name ?? null,
          why: checkpoint.why ?? null,
          recommendation: checkpoint.recommendation ?? null,
        })),
    );
    return {
      ...rowEvidence(scan),
      ruleRevision: document.value.scan.rule_revision,
      scoreComponents: document.value.scan.score_components ?? null,
      profileResults: document.value.scan.profile_results ?? null,
      checkpoints,
    };
  });
