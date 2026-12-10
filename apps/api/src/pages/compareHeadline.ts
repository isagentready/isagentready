import { boundedText, categoryWins, MAX_DETAIL_LENGTH } from "./comparePairs.ts";
import { gradeOptions } from "@isagentready/rankings-page/build";
import * as Str from "effect/String";
import * as Arr from "effect/Array";
import type {
  CategoryPair,
  CheckpointPair,
  CheckpointSide,
  CompareResult,
  CompositionCategory,
  ProfileState,
  SideResult,
} from "@isagentready/rankings-page/compare-model";
import { categoryComposition } from "@isagentready/report/next/composition";
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import { profileLabel } from "@isagentready/scanner/methodology";
import { stepOfHeadlineCategory } from "@isagentready/scanner/methodology-2027-01";

const assessedStatuses: ReadonlySet<string> = new Set(["pass", "partial", "fail"]);

type Category = ReportV4["categories"][number];
type Checkpoint = Category["checkpoints"][number];

const checkpointSide = (point: Checkpoint | undefined): CheckpointSide | null =>
  point === undefined
    ? null
    : {
        status: point.status,
        score: point.score,
        maxScore: point.max_score,
        details: boundedText(point.details, MAX_DETAIL_LENGTH),
        caveat: null,
      };

const pairedCheckpoints = (
  a: Category,
  b: Category,
  locale: string,
): ReadonlyArray<CheckpointPair> => {
  const left = new Map(Arr.map(a.checkpoints, (point) => [point.checkpoint_id, point]));
  const right = new Map(Arr.map(b.checkpoints, (point) => [point.checkpoint_id, point]));
  return Arr.map([...new Map([...left, ...right]).values()], (point) => ({
    id: point.checkpoint_id,
    name: point.name,
    chip: {
      stage: point.stage,
      strength: point.strength,
      detailPath: `/${locale}/methodology/checkpoints/${point.checkpoint_id}`,
      strengthSource: null,
      evidenceType: null,
      arPracticeIds: [],
      failRate: null,
    },
    a: checkpointSide(left.get(point.checkpoint_id)),
    b: checkpointSide(right.get(point.checkpoint_id)),
  }));
};

const journeyOrder = ["find", "read", "act"] as const;

/** How the headline score is built, with the numbers of the scan report, in journey order. */
const composition = (report: ReportV4): ReadonlyArray<CompositionCategory> =>
  Arr.flatMap(journeyOrder, (step) =>
    Arr.flatMap(report.categories, (category) =>
      stepOfHeadlineCategory[category.id] === step
        ? [
            {
              id: category.id,
              step,
              label: category.label,
              weight: category.weight,
              state: category.state,
              unavailable_reason: category.unavailable_reason,
              percentage: category.percentage,
              grade: category.grade,
              ...categoryComposition(report, category),
            },
          ]
        : [],
    ),
  );

export const headlineSide = (report: ReportV4, waf: string | null): SideResult => ({
  domain: report.domain,
  score: report.overall_score,
  grade: report.letter_grade,
  methodologyVersion: report.methodology_version,
  outcome: report.outcome.status,
  outcomeReason: report.outcome.reason,
  waf,
  segments: Arr.flatMap(report.categories, (category) =>
    category.state === "scored" && category.percentage !== null
      ? [
          {
            label: category.label,
            value: category.percentage,
            weight: category.weight,
            color: Str.replaceAll("_", "-")(category.id),
            target: `cat-${category.id}`,
          },
        ]
      : [],
  ),
  stages: Arr.flatMap(report.categories, (category) =>
    category.state === "scored"
      ? Arr.flatMap(category.checkpoints, (point) =>
          assessedStatuses.has(point.status)
            ? [{ stage: stepOfHeadlineCategory[category.id], status: point.status }]
            : [],
        )
      : [],
  ),
  composition: composition(report),
  scanId: report.id,
});

const profileState = (profile: ReportV4["profiles"]["ai_search_visibility"]): ProfileState =>
  profile.state === "scored" && profile.score !== null
    ? { kind: "score", score: profile.score }
    : profile.state === "not_applicable"
      ? { kind: "not_applicable" }
      : { kind: "not_available" };

const profileIds = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
] as const;

export const compareHeadlines = (
  a: ReportV4,
  b: ReportV4,
  wafA: string | null,
  wafB: string | null,
  locale: string,
  translate: (text: string) => string,
): CompareResult => {
  const comparable = a.outcome.status === "scored" && b.outcome.status === "scored";
  const right = new Map(Arr.map(b.categories, (category) => [category.id, category]));
  const categories: ReadonlyArray<CategoryPair> = comparable
    ? Arr.flatMap(a.categories, (left) => {
        const other = right.get(left.id);
        return other === undefined
          ? []
          : [
              {
                id: left.id,
                slug: Str.replaceAll("_", "-")(left.id),
                label: left.label,
                weight: left.weight,
                a: left.percentage,
                b: other.percentage,
                checkpoints: pairedCheckpoints(left, other, locale),
              },
            ];
      })
    : [];
  return {
    state: "compare",
    a: headlineSide(a, wafA),
    b: headlineSide(b, wafB),
    comparable,
    reason: comparable ? null : "score_unavailable",
    bands: gradeOptions(),
    methodologyVersion: comparable ? a.methodology_version : null,
    categories,
    wins: categoryWins(categories),
    profiles: comparable
      ? Arr.map(profileIds, (id) => ({
          label: translate(profileLabel(id)),
          a: profileState(a.profiles[id]),
          b: profileState(b.profiles[id]),
        }))
      : [],
  };
};
