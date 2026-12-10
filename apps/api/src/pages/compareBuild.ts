/**
 * Builds the compare view (`compare-model.ts`) from two stored scans. Port of
 * `CompareLive.assign_comparison/5`, `comparison_profiles/2`,
 * `paired_checkpoints/2` and the helpers of `ScanHelpers` and
 * `CheckpointStages` that the page uses.
 *
 * The module does no I/O. `compareRoute.ts` reads the scans and the
 * documents, and calls the functions below. It lives in the API Worker and
 * not in `packages/rankings-page`, because a package may not import
 * `packages/report` (the zone rules of `.fallowrc.json`). The report builder of `packages/report`
 * gives every score, percentage, label and comparison rule.
 */
import { isContractV4Scan } from "@isagentready/report/generation";
import { buildV4 } from "@isagentready/report/v4";
import { compareHeadlines, headlineSide } from "./compareHeadline.ts";
import type { ReportBuilder, ReportTexts, ReportDependencies } from "@isagentready/report/build";
import { boundedText, categoryWins, MAX_DETAIL_LENGTH } from "./comparePairs.ts";
import { buildComparison, type ComparisonSide } from "@isagentready/report/diff";
import type { CategoryV3, CheckpointV3, ReportV3 } from "@isagentready/report/schema";
import type { StoredScan } from "@isagentready/report/stored-scan";
import { round } from "@isagentready/scanner/elixir";
import { interpolate } from "@isagentready/scanner/messages";
import {
  type Profile,
  profileLabel,
  profiles as methodologyProfiles,
  storedProfile,
} from "@isagentready/scanner/methodology";
import { checkpointJourneyStep } from "@isagentready/scanner/methodology-2027-01";
import { categoryIdToSlug, categoryLabel } from "@isagentready/scanner/taxonomy";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Str from "effect/String";
import type {
  CategoryPair,
  CheckpointPair,
  CheckpointSide,
  CompareResult,
  ProfilePair,
  ProfileState,
  Segment,
  SideResult,
} from "@isagentready/rankings-page/compare-model";

type Locale = "en" | "nl";

/** The longest provider name of a bot protection notice. */
const MAX_PROVIDER_LENGTH = 80;

/** `@category_order` of `ScanHelpers`. */
const categoryOrder: ReadonlyArray<string> = [
  "discovery",
  "structured_data",
  "semantics",
  "agent_protocols",
  "security",
];

/** One side of the comparison: the stored scan and the domain of its website. */
interface CompareInput {
  readonly domain: string;
  readonly scan: StoredScan;
}

const gettext =
  (texts: ReportTexts, locale: Locale) =>
  (msgid: string, bindings: Readonly<Record<string, string>> = {}): string =>
    interpolate(texts.lookup("default", locale, msgid) || msgid, bindings);

/** `parse_waf_info/1`: the provider of a detected bot protection, or `null`. */
const wafProvider = (scan: StoredScan): string | null => {
  const info = scan.waf_info;
  if (!Predicate.isObject(info) || info["detected"] !== true) {
    return null;
  }
  const provider = info["provider"];
  return boundedText(typeof provider === "string" ? provider : "", MAX_PROVIDER_LENGTH);
};

/** `sorted_categories/1`. */
const byCategoryOrder = Order.mapInput(Order.Number, (category: CategoryV3) => {
  const index = categoryOrder.indexOf(category.id);
  return index === -1 ? categoryOrder.length : index;
});

/** The numeric parts of a checkpoint id, for `checkpoint_sort_key/1`. */
const checkpointKey = (id: string): ReadonlyArray<number> =>
  Arr.map(Str.split(".")(id), (part) => (/^\d+$/u.test(part) ? Number(part) : 1_000));

const byCheckpointId = Order.mapInput(Order.Array(Order.Number), checkpointKey);

const legacyId = (checkpoint: CheckpointV3): string => checkpoint.legacy_id ?? checkpoint.id;

/** `gauge_segments/1` and `radar_data/1`: empty when a category has no percentage. */
const segments = (categories: ReadonlyArray<CategoryV3>, label: (id: string) => string) =>
  Arr.some(categories, (category) => category.percentage === null)
    ? []
    : Arr.map(categories, (category): Segment => ({
        label: label(category.id),
        value: category.percentage ?? 0,
        weight: category.weight,
        color: categoryIdToSlug(category.id) ?? category.id,
        target: `cat-${category.id}`,
      }));

/** The core checkpoints that apply, grouped by their 2027-01 journey step. */
const stages = (categories: ReadonlyArray<CategoryV3>) =>
  Arr.flatMap(categories, (category) =>
    Arr.flatMap(category.checkpoints, (checkpoint) => {
      if (checkpoint.score_role !== "core" || !checkpoint.applicable) {
        return [];
      }
      const step = checkpointJourneyStep(
        checkpoint.checkpoint_id ?? checkpoint.id,
        checkpoint.stage ?? null,
      );
      return step === null ? [] : [{ stage: step, status: checkpoint.status }];
    }),
  );

/** `profile_state/1`. */
const profileState = (results: unknown, profile: Profile): ProfileState => {
  const result = storedProfile(results, profile);
  if (!Predicate.isObject(result)) {
    return { kind: "not_available" };
  }
  if (result["applicable"] === false) {
    return { kind: "not_applicable" };
  }
  const score = result["score"];
  return typeof score === "number" && Number.isInteger(score)
    ? { kind: "score", score }
    : { kind: "not_available" };
};

const checkpointSide = (
  checkpoint: CheckpointV3 | undefined,
  caveat: (status: string) => string | null,
): CheckpointSide | null =>
  checkpoint === undefined
    ? null
    : {
        status: checkpoint.status,
        score: checkpoint.score,
        maxScore: checkpoint.max_score,
        details: boundedText(checkpoint.details, MAX_DETAIL_LENGTH),
        caveat: caveat(checkpoint.status),
      };

const chipOf = (checkpoint: CheckpointV3, locale: Locale): CheckpointPair["chip"] =>
  checkpoint.checkpoint_id === undefined
    ? null
    : {
        stage: checkpoint.stage ?? null,
        strength: checkpoint.strength ?? null,
        strengthSource: checkpoint.strength_source ?? null,
        evidenceType: checkpoint.evidence_type ?? null,
        arPracticeIds: checkpoint.ar_practice_ids ?? [],
        detailPath: `/${locale}/methodology/checkpoints/${checkpoint.checkpoint_id}`,
        failRate: null,
      };

/** `paired_checkpoints/2`: the union of the checkpoint ids of both categories, by number. */
const pairCheckpoints = (
  left: CategoryV3,
  right: CategoryV3,
  caveatA: (status: string) => string | null,
  caveatB: (status: string) => string | null,
  locale: Locale,
): ReadonlyArray<CheckpointPair> => {
  const mapA = new Map(
    Arr.map(left.checkpoints, (checkpoint) => [legacyId(checkpoint), checkpoint]),
  );
  const mapB = new Map(
    Arr.map(right.checkpoints, (checkpoint) => [legacyId(checkpoint), checkpoint]),
  );
  const ids = Arr.sort(Arr.dedupe([...mapA.keys(), ...mapB.keys()]), byCheckpointId);
  return Arr.flatMap(ids, (id) => {
    const a = mapA.get(id);
    const b = mapB.get(id);
    const checkpoint = a ?? b;
    return checkpoint === undefined
      ? []
      : [
          {
            id,
            name: checkpoint.name,
            chip: chipOf(checkpoint, locale),
            a: checkpointSide(a, caveatA),
            b: checkpointSide(b, caveatB),
          },
        ];
  });
};

/** The inputs of `buildCompare`. */
interface CompareBuildInput extends ReportDependencies {
  readonly locale: Locale;
  readonly builder: ReportBuilder;
  readonly a: CompareInput;
  readonly b: CompareInput;
}

const legacySide = (
  summary: ComparisonSide,
  categories: ReadonlyArray<CategoryV3>,
  waf: string | null,
  label: (id: string) => string,
): SideResult => ({
  domain: summary.domain,
  score: summary.overall_score === null ? null : round(summary.overall_score),
  grade: summary.letter_grade,
  methodologyVersion: summary.methodology_version,
  waf,
  segments: segments(categories, label),
  stages: stages(categories),
});

/** The compare view of two completed scans. */
const legacyCompare = (input: CompareBuildInput): CompareResult => {
  const { builder, locale, texts } = input;
  const text = gettext(texts, locale);
  const label = (id: string): string => categoryLabel(id, (msgid) => text(msgid)) ?? id;
  const report = (side: CompareInput): ReportV3 | null =>
    Result.getOrNull(builder.buildV3(side.scan, side.domain, { locale }));
  const reportA = report(input.a);
  const reportB = report(input.b);
  const comparison = buildComparison(builder, input.a, input.b);
  const comparable = comparison.comparable && reportA !== null && reportB !== null;
  const reportCategories = (report: ReportV3 | null) =>
    comparable ? Arr.sort(report?.categories ?? [], byCategoryOrder) : [];
  const categoriesA = reportCategories(reportA);
  const categoriesB = reportCategories(reportB);
  const wafA = wafProvider(input.a.scan);
  const wafB = wafProvider(input.b.scan);
  const caveat = (provider: string | null) => (status: string) =>
    provider !== null && (status === "fail" || status === "partial")
      ? text(
          "This check may have failed because %{provider} bot protection served our scanner a challenge page instead of real content.",
          { provider },
        )
      : null;
  const byIdB = new Map(Arr.map(categoriesB, (category) => [category.id, category]));
  const pairs: ReadonlyArray<CategoryPair> = Arr.flatMap(categoriesA, (left) => {
    const right = byIdB.get(left.id);
    return right === undefined
      ? []
      : [
          {
            id: left.id,
            slug: categoryIdToSlug(left.id) ?? left.id,
            label: label(left.id),
            weight: left.weight,
            a: left.percentage,
            b: right.percentage,
            checkpoints: pairCheckpoints(left, right, caveat(wafA), caveat(wafB), locale),
          },
        ];
  });
  const projection = (side: CompareInput) =>
    Result.getOrNull(builder.canonicalScanProjection(side.scan, side.domain));
  const projectionA = projection(input.a);
  const projectionB = projection(input.b);
  const profilePairs: ReadonlyArray<ProfilePair> = comparable
    ? Arr.map(methodologyProfiles, (profile) => ({
        label: text(profileLabel(profile)),
        a: profileState(projectionA?.profile_results, profile),
        b: profileState(projectionB?.profile_results, profile),
      }))
    : [];
  return {
    state: "compare",
    a: legacySide(comparison.left, categoriesA, wafA, label),
    b: legacySide(comparison.right, categoriesB, wafB, label),
    comparable,
    reason: comparison.comparable
      ? comparable
        ? null
        : "evidence_unavailable"
      : comparison.reason,
    methodologyVersion: comparison.comparable ? comparison.methodology_version : null,
    wins: categoryWins(pairs),
    categories: pairs,
    profiles: profilePairs,
  };
};

export const buildCompare = (input: CompareBuildInput): CompareResult => {
  const report = (side: CompareInput) =>
    isContractV4Scan(side.scan)
      ? Result.getOrNull(
          buildV4(input.builder, input, side.scan, side.domain, { locale: input.locale }),
        )
      : null;
  const a = report(input.a);
  const b = report(input.b);
  if (a !== null && b !== null)
    return compareHeadlines(
      a,
      b,
      wafProvider(input.a.scan),
      wafProvider(input.b.scan),
      input.locale,
      gettext(input.texts, input.locale),
    );
  if (a === null && b === null) return legacyCompare(input);
  const mixedSide = (side: CompareInput, headline: typeof a): SideResult => {
    const waf = wafProvider(side.scan);
    if (headline !== null) {
      const { composition: _composition, scanId: _scanId, ...side } = headlineSide(headline, waf);
      return { ...side, segments: [], stages: [] };
    }
    const projection = Result.getOrNull(
      input.builder.canonicalScanProjection(side.scan, side.domain),
    );
    return {
      domain: side.domain,
      methodologyVersion: side.scan.methodology_version,
      score: projection?.overall_score == null ? null : round(projection.overall_score),
      grade: projection?.letter_grade ?? null,
      waf,
      segments: [],
      stages: [],
    };
  };
  return {
    state: "compare",
    a: mixedSide(input.a, a),
    b: mixedSide(input.b, b),
    comparable: false,
    reason:
      input.a.scan.methodology_version === null || input.b.scan.methodology_version === null
        ? "methodology_unavailable"
        : "methodology_changed",
    methodologyVersion: null,
    wins: { a: 0, b: 0, tied: 0 },
    categories: [],
    profiles: [],
  };
};
