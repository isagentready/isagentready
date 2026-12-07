/**
 * The result shapes of the checkers, as `Schema` definitions.
 *
 * The encoded JSON keeps the snake_case keys and the atom values (as strings)
 * of the Elixir scanner, so a parity diff compares key for key. An Elixir
 * checker sets only some keys of a checkpoint map. An absent key stays absent
 * here (`Schema.optionalKey`), and `nil` is `null`.
 */
import * as Schema from "effect/Schema";

/** The category atoms of `Scanner` (`@checkers`), in scoring order. */
export const CategoryId = Schema.Literals([
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
]);
export type CategoryId = typeof CategoryId.Type;

/** The category ids in the order of `@checkers`. */
export const categoryIds: ReadonlyArray<CategoryId> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

/** `Scoring.category_weights/0`. */
export const categoryWeights: Readonly<Record<CategoryId, number>> = {
  discovery: 0.3,
  structured_data: 0.2,
  semantics: 0.2,
  agent_protocols: 0.15,
  security: 0.15,
};

/** `Scanner.format_category/1`: the English label in progress messages. */
export const categoryLabels: Readonly<Record<CategoryId, string>> = {
  discovery: "AI Content Discovery",
  structured_data: "AI Search Signals",
  semantics: "Content & Semantics",
  agent_protocols: "Agent Protocols",
  security: "Security & Trust",
};

/** `Scanner.category_prefix/1`: the checkpoint id prefix of a category. */
export const categoryPrefixes: Readonly<Record<CategoryId, string>> = {
  discovery: "1",
  structured_data: "2",
  semantics: "3",
  agent_protocols: "4",
  security: "5",
};

export const CheckpointStatus = Schema.Literals(["pass", "partial", "fail", "skip"]);
export type CheckpointStatus = typeof CheckpointStatus.Type;

export const CheckpointReference = Schema.Struct({
  title: Schema.String,
  url: Schema.String,
});
export type CheckpointReference = typeof CheckpointReference.Type;

/**
 * The bindings of a message. A value fills a `%{name}` placeholder. The
 * scanner also reads some bindings as data (for example `surface_evidence`,
 * a list, and `response_status`), so a value is any JSON value.
 */
export const Bindings = Schema.Record(Schema.String, Schema.Json);
export type Bindings = typeof Bindings.Type;

/**
 * `Checkers.Behaviour.checkpoint_result()`.
 *
 * `name`, `details`, `recommendation` and `why` hold the English message id
 * (the Gettext `msgid` of the `scanner` domain), with `%{name}` placeholders.
 * `details_bindings` and `recommendation_bindings` hold the values. See
 * `messages.ts`.
 *
 * The keys are all keys that the Elixir checkers set on a checkpoint (a
 * search of the map literals and `Map.put` calls in `lib/isagentready/scanning`).
 * `evidence` holds structured evidence, for example `skip_reason`. The keys
 * that `PublicReport` adds (`score_role`, `maturity`, `priority` and others)
 * belong to the report shape, not to the checker result.
 */
export const Checkpoint = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: CheckpointStatus,
  score: Schema.Int,
  max_score: Schema.Int,
  details: Schema.String,
  details_bindings: Schema.optionalKey(Schema.NullOr(Bindings)),
  reason_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
  observed: Schema.optionalKey(Schema.NullOr(Schema.Json)),
  evidence: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Json))),
  recommendation: Schema.optionalKey(Schema.NullOr(Schema.String)),
  recommendation_bindings: Schema.optionalKey(Schema.NullOr(Bindings)),
  why: Schema.optionalKey(Schema.NullOr(Schema.String)),
  code_example: Schema.optionalKey(Schema.NullOr(Schema.String)),
  references: Schema.optionalKey(Schema.NullOr(Schema.Array(CheckpointReference))),
});
export type Checkpoint = typeof Checkpoint.Type;

/**
 * `Checkers.Behaviour.check_result()`. `weight` is present only on the error
 * result of a failed checker (`Scanner.error_result/2`).
 */
export const CategoryResult = Schema.Struct({
  category: CategoryId,
  score: Schema.Int,
  max_score: Schema.Int,
  checkpoints: Schema.Array(Checkpoint),
  weight: Schema.optionalKey(Schema.Finite),
});
export type CategoryResult = typeof CategoryResult.Type;

export const TrainingExposureStatus = Schema.Literals(["found", "not_found", "unknown", "partial"]);
export type TrainingExposureStatus = typeof TrainingExposureStatus.Type;

/**
 * One check of `TrainingExposureChecker`. Some checks set `details_bindings`
 * for the placeholders of `details`, as a scored checkpoint does.
 */
export const TrainingExposureCheck = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: TrainingExposureStatus,
  details: Schema.String,
  details_bindings: Schema.optionalKey(Schema.NullOr(Bindings)),
  extra: Schema.NullOr(Schema.Json),
});
export type TrainingExposureCheck = typeof TrainingExposureCheck.Type;

export const TrainingExposure = Schema.Struct({
  checks: Schema.Array(TrainingExposureCheck),
  summary: Schema.String,
});
export type TrainingExposure = typeof TrainingExposure.Type;

/** `Scanner.detect_waf/1`. */
export const WafInfo = Schema.Union([
  Schema.Struct({ detected: Schema.Literal(false) }),
  Schema.Struct({
    detected: Schema.Literal(true),
    provider: Schema.String,
    type: Schema.String,
    confidence: Schema.Literals(["high", "medium"]),
  }),
]);
export type WafInfo = typeof WafInfo.Type;

/** The score and the maximum of a category: the sums over its checkpoints. */
export const checkpointTotals = (
  checkpoints: ReadonlyArray<Pick<Checkpoint, "score" | "max_score">>,
): { readonly score: number; readonly max_score: number } => {
  let score = 0;
  let maximum = 0;
  for (const checkpoint of checkpoints) {
    score += checkpoint.score;
    maximum += checkpoint.max_score;
  }
  return { score, max_score: maximum };
};

/**
 * `Helpers.reason_code/2`: the machine reason code for a fail or partial
 * status, else `null`.
 */
export const reasonCode = (status: CheckpointStatus, code: string): string | null =>
  status === "fail" || status === "partial" ? code : null;

/**
 * `Helpers.timeout_checkpoint/2`: the sentinel checkpoint for a parallel probe
 * that exceeded the task budget of its category.
 */
export const timeoutCheckpoint = (id: string, maxScore: number): Checkpoint => ({
  id,
  name: "Endpoint check timed out",
  status: "fail",
  score: 0,
  max_score: maxScore,
  reason_code: "check_timed_out",
  observed: {},
  details: "Request timed out - the site may be blocking automated access.",
  recommendation: null,
  why: null,
  code_example: null,
  references: null,
});
