/**
 * The scoring of a scan in the runner. Port of the scoring part of
 * `Scanner.scan/2` and of the checkpoint metadata of `save_scan_results/2`.
 *
 * `scoreRun` gives the stable-core score under the methodology of the scan,
 * the readiness profiles, the score components and the industry. A category
 * whose checker failed (it crashed or timed out) is
 * unavailable: the scan then has no overall score and no grade, so it does
 * not reach a public ranking.
 *
 * Each checkpoint gets its methodology metadata, as `save_scan_results/2`
 * stores it. An unknown checkpoint id is a defect, where Elixir raises.
 */
import { categoryPrefixes, type CategoryResult } from "@isagentready/scanner/checkpoint";
import { checkpointMetadata } from "@isagentready/scanner/methodology";
import {
  methodologyRegistry,
  scorePageWithMethodology,
} from "@isagentready/scanner/methodology-registry";
import { type ScanRun, scoreRun } from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  type CheckpointRole,
  LetterGrade,
  type PageScores,
  type ScanScores,
} from "../rpc/protocol.ts";

export class ScanScoring extends Context.Service<
  ScanScoring,
  {
    readonly score: (run: ScanRun, url: string) => Effect.Effect<ScanScores>;
    /** The page score of a run with the target `page`. */
    readonly scorePage: (run: ScanRun) => Effect.Effect<PageScores>;
  }
>()("@isagentready/scan-runner/ScanScoring") {}

const toJson = (value: unknown): Effect.Effect<Schema.Json> =>
  Schema.decodeUnknownEffect(Schema.Json)(value).pipe(Effect.orDie);

const isLetterGrade = Schema.is(LetterGrade);

const integerOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

/**
 * The D1 metadata of one checkpoint. A version of the 2027 generation holds
 * its roles in its own rules: D1 keeps the coarse role (core, bonus,
 * informational) and no tier.
 */
/**
 * The evidence tier of a checkpoint of a version without checkpoint metadata
 * (2027-01): the score role of the version. A checkpoint outside the score is
 * `experimental`, so the benchmark rates leave it out.
 */
const tierOfRole = {
  core: "standard",
  bonus: "emerging",
  informational: "experimental",
} as const satisfies Record<
  NonNullable<CheckpointRole["score_role"]>,
  NonNullable<CheckpointRole["evidence_tier"]>
>;

const diagnosticIds = new Set(
  Arr.map(Record.values(categoryPrefixes), (prefix) => `${prefix}.error`),
);

const roleOf = (id: string, version: string): CheckpointRole | undefined => {
  const metadata =
    checkpointMetadata(id, version) ?? (diagnosticIds.has(id) ? checkpointMetadata(id) : undefined);
  if (metadata !== undefined) {
    return {
      evidence_tier: metadata.evidence_tier,
      score_role: metadata.score_role,
      profile_applicability: metadata.profiles,
      surface_applicability: metadata.surfaces,
    };
  }
  const rule = methodologyRegistry.rules(version)?.checkpoint(id);
  return rule === undefined
    ? undefined
    : {
        evidence_tier: tierOfRole[rule.score_role],
        score_role: rule.score_role,
        profile_applicability: [],
        surface_applicability: [...rule.surfaces],
      };
};

/** The metadata of each checkpoint of the run, by id. */
const checkpointRoles = (
  categories: ReadonlyArray<CategoryResult>,
  version: string,
): Effect.Effect<Readonly<Record<string, CheckpointRole>>> =>
  Effect.forEach(
    Arr.flatMap(categories, (category) => category.checkpoints),
    (checkpoint) => {
      const role = roleOf(checkpoint.id, version);
      return role === undefined
        ? Effect.die(new Error(`Unknown checkpoint ${checkpoint.id} for methodology ${version}`))
        : Effect.succeed([checkpoint.id, role] as const);
    },
  ).pipe(Effect.map(Record.fromEntries));

/**
 * The scoring of `Scanner.scan/2`. A profile score error is a defect, where
 * Elixir raises: the runner host then reports a crash, and the workflow
 * tries again.
 */
export const methodologyScoring: Layer.Layer<ScanScoring> = Layer.succeed(ScanScoring, {
  score: (run, url) =>
    Effect.gen(function* () {
      const scored = yield* Effect.fromResult(scoreRun(run, url)).pipe(Effect.orDie);
      const grade = scored.letter_grade;
      return {
        overall_score: integerOrNull(scored.overall_score),
        letter_grade: grade !== null && isLetterGrade(grade) ? grade : null,
        stable_core_score: integerOrNull(scored.score_components.stable_core.score),
        score_components: yield* toJson(scored.score_components),
        profile_results: yield* toJson(scored.profiles),
        industry: scored.industry,
        category_weights: Record.fromEntries(
          Arr.flatMap(scored.categories, (category) =>
            typeof category.category === "string"
              ? [[category.category, category.weight] as const]
              : [],
          ),
        ),
        checkpoint_roles: yield* checkpointRoles(run.categories, run.methodology_version),
      };
    }),
  scorePage: (run) =>
    Effect.gen(function* () {
      const scored = yield* Effect.fromResult(
        scorePageWithMethodology(run.categories, {
          methodologyVersion: run.methodology_version,
          surfaces: run.surfaces,
        }),
      ).pipe(Effect.orDie);
      return {
        outcome: scored.outcome,
        page_score: scored.page_score,
        categories: Arr.map(scored.categories, ({ id, percentage, state, unavailable_reason }) => ({
          id,
          state,
          percentage,
          unavailable_reason,
        })),
        surfaces: scored.surfaces,
        checkpoint_roles: yield* checkpointRoles(run.categories, run.methodology_version),
      };
    }),
});
