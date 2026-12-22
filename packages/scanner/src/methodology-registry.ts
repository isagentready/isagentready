/**
 * The methodology versions that the scanner can score, and the entry points
 * of `Scoring.score_scan/2` and `Scoring.action_impact/2`.
 *
 * Stored scans are read under their own version, so each version keeps its
 * rules. A new version is one more `MethodologyRules` value in the list:
 * data (categories, weights, checkpoint rules, grade bands) and, when the
 * headline formula changes, one aggregate function (see `defineMethodology`).
 */
import * as Arr from "effect/Array";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { Fields } from "./fields.ts";
import { defineHeadlineMethodology, type HeadlineVersion } from "./headline-scoring.ts";
import { checkerRules202701, version202701 } from "./methodology-2027-01.ts";
import {
  elixirRules,
  methodologyVersion,
  supportedVersions,
  UnsupportedMethodologyVersion,
} from "./methodology.ts";
import { type PageScore, scorePage } from "./page-scoring.ts";
import {
  type ActionImpact,
  actionImpactWithRules,
  type MethodologyRules,
  type MethodologyScore,
  type ScoringCategoryInput,
} from "./scoring.ts";

export interface ScoreScanOptions {
  readonly methodologyVersion: string;
  /** The detected surfaces. Default: `["website"]`. */
  readonly surfaces?: ReadonlyArray<string>;
}

export interface MethodologyRegistry {
  /** The registered versions, in registration order. */
  readonly versions: ReadonlyArray<string>;
  /** The rules of a version, or `undefined`. */
  readonly rules: (version: string) => MethodologyRules | undefined;
  /** The version, when it is registered. */
  readonly validate: (version: unknown) => Result.Result<string, UnsupportedMethodologyVersion>;
  /** `score_scan/2`: scores category results under a registered version. */
  readonly scoreScan: (
    categories: ReadonlyArray<ScoringCategoryInput>,
    options: ScoreScanOptions,
  ) => Result.Result<MethodologyScore, UnsupportedMethodologyVersion>;
}

/** A registry of methodology versions. A later entry with the same version replaces an earlier one. */
export const makeMethodologyRegistry = (
  entries: ReadonlyArray<MethodologyRules>,
): MethodologyRegistry => {
  const byVersion = new Map(Arr.map(entries, (rules) => [rules.version, rules] as const));
  return {
    versions: [...byVersion.keys()],
    rules: (version) => byVersion.get(version),
    validate: (version) =>
      typeof version === "string" && byVersion.has(version)
        ? Result.succeed(version)
        : Result.fail(new UnsupportedMethodologyVersion({ version })),
    scoreScan: (categories, options) => {
      const rules = byVersion.get(options.methodologyVersion);
      return rules === undefined
        ? Result.fail(new UnsupportedMethodologyVersion({ version: options.methodologyVersion }))
        : Result.succeed(rules.scoreScan(categories, options.surfaces ?? ["website"]));
    },
  };
};

/**
 * Every version that the scanner can score: `2027-01`, then the versions of
 * the Elixir scanner, newest first.
 */
export const methodologyRegistry: MethodologyRegistry = makeMethodologyRegistry([
  defineHeadlineMethodology(version202701, checkerRules202701),
  ...Arr.map(supportedVersions, elixirRules),
]);

/**
 * `Scoring.score_scan/2`: scores a scan under a supported methodology
 * version. Only stable-core checkpoints that apply to the detected surfaces
 * count. The headline is `null` until every scored category is complete and
 * one category has an applicable maximum.
 */
export const scoreScanWithMethodology = (
  categories: ReadonlyArray<ScoringCategoryInput>,
  options: ScoreScanOptions,
): Result.Result<MethodologyScore, UnsupportedMethodologyVersion> =>
  methodologyRegistry.scoreScan(categories, options);

/** The versions with a page score: the versions whose checkpoints have a scope. */
const pageVersions: ReadonlyArray<HeadlineVersion> = [version202701];

/** A methodology version that has no page score. */
export class PageScoreUnsupported extends Schema.TaggedError<PageScoreUnsupported>()(
  "@isagentready/scanner/PageScoreUnsupported",
  { version: Schema.String },
) {}

/** The version when it has a page score. */
const pageVersion = (version: string): Result.Result<HeadlineVersion, PageScoreUnsupported> =>
  Result.fromOption(
    Arr.findFirst(pageVersions, (spec) => spec.version === version),
    () => new PageScoreUnsupported({ version }),
  );

/** The version id, when the version has a page score. */
export const validatePageVersion = (version: string): Result.Result<string, PageScoreUnsupported> =>
  Result.map(pageVersion(version), (spec) => spec.version);

/** The page score of the evidence of a page scan under a version (`page-scoring.ts`). */
export const scorePageWithMethodology = (
  categories: ReadonlyArray<ScoringCategoryInput>,
  options: ScoreScanOptions,
): Result.Result<PageScore, PageScoreUnsupported> =>
  Result.map(pageVersion(options.methodologyVersion), (spec) =>
    scorePage(spec, categories, options.surfaces ?? ["website"]),
  );

/**
 * `Scoring.action_impact/2`: the stable-core headline change when one action
 * is complete, under the current version.
 */
export const actionImpact = (
  categories: ReadonlyArray<Fields>,
  action: Fields,
  rules: MethodologyRules = elixirRules(methodologyVersion),
): ActionImpact => actionImpactWithRules(categories, action, rules);
