/**
 * The R2 scan document of a completed scan and the D1 completion that the
 * workflow derives from it. docs/architecture/d1-data-model.md, section
 * "R2 scan document", defines the format.
 *
 * The workflow stores the document first. `ScanDocumentStore.put` keeps the
 * first document of a scan. The completion always comes from the stored
 * document, so a retried step cannot write D1 rows that differ from the
 * document that D1 refers to.
 */
import type { ScanCompletion, RankingProjection } from "@isagentready/db/Scanning";
import type { ScanRow, WebsiteRow } from "@isagentready/db/Rows";
import type { CheckpointRole, ScanResult } from "@isagentready/scan-runner/protocol";
import {
  CategoryId,
  type CategoryResult,
  type Checkpoint,
  categoryWeights,
} from "@isagentready/scanner/checkpoint";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { isContractV4Scan } from "@isagentready/report/generation";
import type { ReportBuilder } from "@isagentready/report/build";
import type { InvalidPublicDomain } from "@isagentready/report/routes";
import {
  decodeStoredScan,
  type StoredScan,
  type StoredScanInvalid,
} from "@isagentready/report/stored-scan";
import { isoMicros } from "./time.ts";
import { currentMethodologyVersion } from "@isagentready/scanner/current-version";

const SCAN_DOCUMENT_SCHEMA = "scan-document/1";

/** `@canonical_ranking_projection_version` of `Scanning`. */
const RANKING_PROJECTION_VERSION = 2;

const NullableString = Schema.NullOr(Schema.String);

const DocumentCheckpoint = Schema.Struct({
  checkpoint_id: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["pass", "partial", "fail", "skip"]),
  score: Schema.Int,
  max_score: Schema.Int,
  reason_code: NullableString,
  evidence_tier: Schema.NullOr(
    Schema.Literals(["standard", "supported", "emerging", "experimental"]),
  ),
  score_role: Schema.NullOr(Schema.Literals(["core", "bonus", "informational"])),
  profile_applicability: Schema.NullOr(Schema.Array(Schema.String)),
  surface_applicability: Schema.NullOr(Schema.Array(Schema.String)),
  details: Schema.String,
  details_bindings: Schema.NullOr(Schema.Json),
  recommendation: NullableString,
  recommendation_bindings: Schema.NullOr(Schema.Json),
  why: NullableString,
  code_example: NullableString,
  references: Schema.NullOr(Schema.Json),
  observed: Schema.NullOr(Schema.Json),
});

const DocumentCategory = Schema.Struct({
  category: CategoryId,
  score: Schema.Int,
  max_score: Schema.Int,
  weight: Schema.Int,
  checkpoints: Schema.Array(DocumentCheckpoint),
});

/** The scan document. The open fields stay JSON. */
export const ScanDocument = Schema.Struct({
  schema: Schema.Literal(SCAN_DOCUMENT_SCHEMA),
  scan: Schema.Struct({
    id: Schema.String,
    website_id: Schema.String,
    domain: Schema.String,
    url: Schema.String,
    status: Schema.Literal("completed"),
    methodology_version: NullableString,
    /** The revision of the rules of the version. An older document does not have it. */
    rule_revision: Schema.optionalKey(Schema.Int),
    overall_score: Schema.NullOr(Schema.Int),
    letter_grade: Schema.NullOr(Schema.Literals(["F", "D", "C", "B", "A", "A+"])),
    scan_duration_ms: Schema.NullOr(Schema.Int),
    inserted_at: Schema.String,
    started_at: NullableString,
    completed_at: Schema.String,
    training_exposure: Schema.NullOr(Schema.Json),
    waf_info: Schema.Json,
    profile_results: Schema.Json,
    surface_classification: Schema.Json,
    score_components: Schema.Json,
  }),
  categories: Schema.Array(DocumentCategory),
  public_snapshot: Schema.NullOr(Schema.Json),
});
type ScanDocument = typeof ScanDocument.Type;

type DocumentCheckpoint = typeof DocumentCheckpoint.Type;

/** The times of the document have 6 fraction digits, as the converted documents of Phoenix. */
const iso = isoMicros;

const byCategory = Order.mapInput(
  Order.String,
  (category: { readonly category: string }) => category.category,
);
const byCheckpoint = Order.mapInput(
  Order.String,
  (checkpoint: { readonly checkpoint_id: string }) => checkpoint.checkpoint_id,
);

/**
 * Keeps the first checkpoint of each id. D1 keys a checkpoint by scan,
 * category and id; a duplicate would fail the whole completion batch.
 */
const uniqueCheckpoints = (
  checkpoints: ReadonlyArray<DocumentCheckpoint>,
): ReadonlyArray<DocumentCheckpoint> =>
  Arr.dedupeWith(checkpoints, (left, right) => left.checkpoint_id === right.checkpoint_id);

/** `undefined` becomes `null`: the document has each key. */
const orNull = <A>(value: A | null | undefined): A | null => value ?? null;

/** One checkpoint of the document, with the methodology roles of the scoring. */
const documentCheckpoint = (
  checkpoint: Checkpoint,
  role: CheckpointRole | undefined,
): DocumentCheckpoint => ({
  checkpoint_id: checkpoint.id,
  name: checkpoint.name,
  status: checkpoint.status,
  score: checkpoint.score,
  max_score: checkpoint.max_score,
  reason_code: orNull(checkpoint.reason_code),
  evidence_tier: orNull(role?.evidence_tier),
  score_role: orNull(role?.score_role),
  profile_applicability: orNull(role?.profile_applicability),
  surface_applicability: orNull(role?.surface_applicability),
  details: checkpoint.details,
  details_bindings: orNull(checkpoint.details_bindings),
  recommendation: orNull(checkpoint.recommendation),
  recommendation_bindings: orNull(checkpoint.recommendation_bindings),
  why: orNull(checkpoint.why),
  code_example: orNull(checkpoint.code_example),
  references: orNull(checkpoint.references),
  observed: orNull(checkpoint.observed),
});

/** The evidence categories of a document in a fixed order, each with its checkpoints by id. */
export const documentCategories = (
  results: ReadonlyArray<CategoryResult>,
  roles: Readonly<Record<string, CheckpointRole>>,
  weightOf: (category: CategoryId) => number,
): ReadonlyArray<typeof DocumentCategory.Type> =>
  Arr.sort(
    Arr.map(results, (category) => ({
      category: category.category,
      score: category.score,
      max_score: category.max_score,
      weight: weightOf(category.category),
      checkpoints: Arr.sort(
        uniqueCheckpoints(
          Arr.map(category.checkpoints, (checkpoint) =>
            documentCheckpoint(checkpoint, roles[checkpoint.id]),
          ),
        ),
        byCheckpoint,
      ),
    })),
    byCategory,
  );

/** Builds the document of a completed scan from the runner result. */
export const buildScanDocument = (input: {
  readonly scan: ScanRow;
  readonly website: WebsiteRow;
  readonly result: ScanResult;
  readonly completedAt: number;
}): ScanDocument => {
  const { scan, website, result, completedAt } = input;
  return {
    schema: SCAN_DOCUMENT_SCHEMA,
    scan: {
      id: scan.id,
      website_id: website.id,
      domain: website.domain,
      url: website.url,
      status: "completed",
      methodology_version: scan.methodology_version,
      ...(result.rule_revision === undefined ? {} : { rule_revision: result.rule_revision }),
      overall_score: result.scores.overall_score,
      letter_grade: result.scores.letter_grade,
      scan_duration_ms: scan.started_at === null ? null : completedAt - scan.started_at,
      inserted_at: iso(scan.inserted_at),
      started_at: scan.started_at === null ? null : iso(scan.started_at),
      completed_at: iso(completedAt),
      training_exposure: result.training_exposure,
      waf_info: result.waf_info,
      profile_results: result.scores.profile_results,
      // `Scanner.scan/2` stores `%{"surfaces" => surfaces}`.
      surface_classification: { surfaces: result.surfaces },
      score_components: result.scores.score_components,
    },
    categories: documentCategories(
      result.categories,
      result.scores.checkpoint_roles,
      // Elixir stores `round(weight * 100)` of the scored category.
      (category) =>
        Math.round((result.scores.category_weights[category] ?? categoryWeights[category]) * 100),
    ),
    public_snapshot: null,
  };
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Arr.isArray(value);

/** `score_components.stable_core.score` when it is an integer. */
const stableCoreScore = (components: unknown): number | null => {
  const stable = isRecord(components) ? components["stable_core"] : undefined;
  const score = isRecord(stable) ? stable["score"] : undefined;
  return typeof score === "number" && Number.isInteger(score) ? score : null;
};

/** The stored scan of a document, as the report builder reads it. */
const storedScanOf = (document: ScanDocument): Result.Result<StoredScan, StoredScanInvalid> =>
  decodeStoredScan(document);

/** API v1 keeps the profiles from the v2 snapshot or from the original scan. */
const v1Profiles = (scan: StoredScan, domain: string, builder: ReportBuilder): unknown => {
  const snapshot =
    scan.public_snapshot == null
      ? null
      : Result.getOrNull(builder.buildV2(scan, domain, { locale: "en" }));
  return isRecord(snapshot?.profiles) ? snapshot.profiles : (scan.profile_results ?? {});
};

/** The current report supplies the ranking score, profiles and category evidence. */
export const rankingProjection = (
  scan: StoredScan,
  domain: string,
  builder: ReportBuilder,
): Result.Result<Omit<RankingProjection, "v1ProfileResults">, InvalidPublicDomain> =>
  Result.map(builder.canonicalScanProjection(scan, domain), (canonical) => {
    const score =
      scan.methodology_version === currentMethodologyVersion
        ? { overallScore: canonical.overall_score, letterGrade: canonical.letter_grade }
        : { overallScore: null, letterGrade: null };
    if (canonical.headline !== undefined) {
      return {
        ...score,
        profileResults: canonical.profile_results,
        headline: canonical.headline,
        projectionVersion: 3,
      };
    }
    return {
      ...score,
      profileResults:
        scan.public_snapshot == null ? (scan.profile_results ?? null) : canonical.profile_results,
      projectionVersion: RANKING_PROJECTION_VERSION,
    };
  });

/**
 * `PublicReport.snapshot_bundle/2` at completion: the reports of each
 * locale, kept in the document. Each later read of the snapshot shows the
 * scan as it was.
 */
export const withPublicSnapshot = (
  document: ScanDocument,
  builder: ReportBuilder,
): Result.Result<ScanDocument, StoredScanInvalid | InvalidPublicDomain | Schema.SchemaError> =>
  Result.flatMap(storedScanOf(document), (scan) =>
    Result.flatMap(builder.snapshotBundle(scan, document.scan.domain), (bundle) =>
      Result.map(Schema.decodeUnknownResult(Schema.Json)(bundle), (snapshot) => ({
        ...document,
        public_snapshot: snapshot,
      })),
    ),
  );

/**
 * A scan can complete when its report cannot be built. An older scan keeps its stored headline.
 * A current scan waits for the backfill to read its public headline.
 */
export const storedCompletionOf = (document: ScanDocument, sha256: Uint8Array): ScanCompletion => {
  const current = isContractV4Scan(document.scan);
  return completion(document, sha256, {
    overallScore: current ? null : document.scan.overall_score,
    letterGrade: current ? null : document.scan.letter_grade,
    profileResults: current ? {} : document.scan.profile_results,
    v1ProfileResults: document.scan.profile_results ?? {},
    projectionVersion: RANKING_PROJECTION_VERSION,
  });
};

export const completionOf = (
  document: ScanDocument,
  sha256: Uint8Array,
  builder: ReportBuilder,
): Result.Result<ScanCompletion, StoredScanInvalid | InvalidPublicDomain> =>
  Result.flatMap(storedScanOf(document), (scan) =>
    Result.map(rankingProjection(scan, document.scan.domain, builder), (ranking) =>
      completion(document, sha256, {
        ...ranking,
        v1ProfileResults: v1Profiles(scan, document.scan.domain, builder),
      }),
    ),
  );

const completion = (
  document: ScanDocument,
  sha256: Uint8Array,
  ranking: RankingProjection,
): ScanCompletion => ({
  scanId: document.scan.id,
  overallScore: document.scan.overall_score,
  letterGrade: document.scan.letter_grade,
  stableCoreScore: stableCoreScore(document.scan.score_components),
  categories: Arr.map(document.categories, (category) => ({
    category: category.category,
    score: category.score,
    maxScore: category.max_score,
    weight: category.weight,
    checkpoints: Arr.map(category.checkpoints, (checkpoint) => ({
      checkpointId: checkpoint.checkpoint_id,
      status: checkpoint.status,
      score: checkpoint.score,
      maxScore: checkpoint.max_score,
      reasonCode: checkpoint.reason_code,
      evidenceTier: checkpoint.evidence_tier,
      scoreRole: checkpoint.score_role,
    })),
  })),
  ranking,
  documentSha256: sha256,
  // D1 keeps the times of the document, also when the step runs later or again.
  completedAt: DateTime.toEpochMillis(DateTime.makeUnsafe(document.scan.completed_at)),
});
