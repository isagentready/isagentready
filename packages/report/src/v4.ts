/**
 * Report contract 4.0: the public report of a scan under methodology
 * `2027-01` (docs/architecture/public-report.md, "Report contract 4.0").
 *
 * The version data of the scanner decides every structural part: the
 * headline categories, the panels, the roles, the points and the grade
 * bands. A page or a client reads the categories and panels from the report,
 * not from a fixed list. A stored scan keeps the contract of its version:
 * `isContractV4Scan` is true only for a scan of the 2027 generation, and the
 * v3 builder keeps every older scan.
 *
 * The parts that do not depend on the methodology (surfaces, access
 * blockers, the stage summary, the spec alignment and the AR assessment)
 * come from the v3 builder of the same scan.
 */
import {
  type HeadlineScore,
  headlineImpact,
  scoreHeadline,
} from "@isagentready/scanner/headline-scoring";
import {
  headlineCategoryLabels,
  methodology202701,
  retired202701,
  version202701,
} from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import { identity } from "effect/Function";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { gateBlocker, gateReasonOf, remedyMessageOf, robotsGroups } from "./access-gate.ts";
import type { ReportBuilder, ReportDependencies } from "./build.ts";
import { storedCheckpoints, storedEvidence, storedSurfaces } from "./generation.ts";
import { byExactImpact } from "./next/fix-order.ts";
import { ReportV4 } from "./next/report-v4.ts";
import {
  checkpointsOf,
  type CheckpointV4,
  checkpointV4,
  type Context,
  detailPrefixOf,
  type HeadlineCategoryV4,
  isIssue,
  issueOf,
  messageV4,
  safeReason,
  type IssueV4,
  panelsOf,
  storedUsage,
  textOf,
} from "./parts-v4.ts";
import { fillVerify, type InvalidPublicDomain, type Locale } from "./routes.ts";
import type { ReportV3 } from "./schema.ts";
import type { StoredScan } from "./stored-scan.ts";
import { fieldOf } from "./values.ts";

const decodeStoredV4 = Schema.decodeUnknownOption(ReportV4);
/** The score impact of fixing one checkpoint, or `null` without a headline. */
const impactOf = (
  stableId: string,
  evidence: ReadonlyArray<Readonly<Record<string, unknown>>>,
  surfaces: ReadonlyArray<string>,
): IssueV4["score_impact"] => {
  const rule = Arr.findFirst(version202701.checkpoints, (entry) => entry.stableId === stableId);
  const impact =
    rule._tag === "None" ? null : headlineImpact(version202701, evidence, surfaces, rule.value.id);
  return impact === null ? null : { ...impact, exact_score_delta: Math.max(0, impact.score_delta) };
};

const issuesOf = (
  categories: ReadonlyArray<HeadlineCategoryV4>,
  evidence: ReadonlyArray<Readonly<Record<string, unknown>>>,
  surfaces: ReadonlyArray<string>,
): ReadonlyArray<IssueV4> =>
  Arr.sort(
    Arr.flatMap(categories, (category) =>
      Arr.map(Arr.filter(category.checkpoints, isIssue), (checkpoint) =>
        issueOf(category.id, checkpoint, impactOf(checkpoint.checkpoint_id, evidence, surfaces)),
      ),
    ),
    byExactImpact,
  );

const categoryOf = (
  context: Context,
  category: HeadlineScore["categories"][number],
): HeadlineCategoryV4 => ({
  id: category.id,
  label:
    textOf(context, headlineCategoryLabels[category.id], null) ??
    headlineCategoryLabels[category.id],
  weight: category.weight,
  state: category.state,
  score: category.score,
  max_score: category.max_score,
  percentage: category.percentage,
  grade: category.grade === null ? null : gradeOf(category.grade),
  unavailable_reason: category.unavailable_reason,
  checkpoints: checkpointsOf(
    context,
    (rule) => rule.role === "headline" && rule.category === category.id,
  ),
});

/**
 * The access gate: its checkpoint and, when it fails, the blocker, the one
 * remedy and the robots.txt policy.
 */
const accessGateOf = (context: Context): ReportV4["access_gate"] => {
  const rule = Arr.findFirst(version202701.checkpoints, (entry) => entry.role === "gate");
  const gate = rule._tag === "None" ? null : checkpointV4(context, rule.value);
  const stored = rule._tag === "None" ? undefined : context.stored.get(rule.value.id);
  if (gate === null || stored === undefined || stored.status !== "fail") {
    return {
      passed: gate === null ? null : gate.status !== "fail",
      checkpoint: gate,
      blocker: null,
      remedy: null,
      robots_policy: null,
    };
  }
  const blocker = gateBlocker(stored, gateReasonOf(stored));
  const remedy = remedyMessageOf(stored, blocker.remedy);
  const status = (id: string): CheckpointV4["status"] | null =>
    context.stored.get(id)?.status ?? null;
  return {
    passed: false,
    checkpoint: gate,
    blocker: {
      reason: blocker.reason,
      reason_code: safeReason(blocker.reason_code),
      http_status: blocker.http_status,
      message: messageV4(context, blocker.message, blocker.bindings),
    },
    remedy: {
      id: blocker.remedy,
      message: messageV4(context, remedy.message, remedy.bindings),
    },
    robots_policy: {
      robots_txt: status("1.1"),
      ai_crawler_directives: status("1.2"),
      ...robotsGroups(context.stored.get("1.2")),
    },
  };
};

const unavailableProfile = { score: null, grade: null, state: "unavailable" } as const;

/**
 * A report whose gate failed keeps no checkpoint, panel entry or issue
 * behind the gate: the scanner read the page that blocked it, not the site.
 * It also makes no claim of applicability: each category and each profile
 * is unavailable for the gate reason, and the detected surfaces are
 * unknown. A category keeps its weight. The rule follows the gate
 * checkpoint, so it also holds when a checker failed too (`incomplete`).
 */
const withoutEvidenceBehindGate = (report: ReportV4): ReportV4 => {
  if (report.access_gate.passed !== false) {
    return report;
  }
  const reason = report.access_gate.blocker?.reason ?? "access_error";
  return {
    ...report,
    categories: Arr.map(report.categories, (category) => ({
      ...category,
      state: "unavailable",
      score: null,
      max_score: null,
      percentage: null,
      grade: null,
      unavailable_reason: reason,
      checkpoints: [],
    })),
    panels: [],
    issues: [],
    profiles: {
      ai_search_visibility: unavailableProfile,
      browser_agent_usability: unavailableProfile,
      api_tool_readiness: unavailableProfile,
    },
    surfaces: { ...report.surfaces, detected: null },
  };
};

const profilesOf = (headline: HeadlineScore): ReportV4["profiles"] => ({
  ai_search_visibility: profileOf(headline.profiles.ai_search_visibility),
  browser_agent_usability: profileOf(headline.profiles.browser_agent_usability),
  api_tool_readiness: profileOf(headline.profiles.api_tool_readiness),
});

/** The parts of the v3 report that do not depend on the methodology. */
const sharedParts = (v3: ReportV3) => ({
  id: v3.id,
  domain: v3.domain,
  status: v3.status,
  surfaces: v3.surfaces,
  access_blockers: v3.access_blockers,
  ...(v3.stage_summary === undefined ? {} : { stage_summary: v3.stage_summary }),
  ...(v3.spec_alignment === undefined ? {} : { spec_alignment: v3.spec_alignment }),
  ...(v3.ar_assessment === undefined ? {} : { ar_assessment: v3.ar_assessment }),
  scanned_at: v3.scanned_at,
  report_url: v3.report_url,
  snapshot_url: v3.snapshot_url,
});

/**
 * The 4.0 report that the snapshot of the scan holds, or `null`. The decode
 * keeps only the fields of contract 4.0. A report that a snapshot stored
 * before the browser probe was removed loses its `browser_journeys` field.
 */
const frozenV4 = (scan: StoredScan, v3: ReportV3, locale: Locale): ReportV4 | null => {
  const byLocale = fieldOf(fieldOf(scan.public_snapshot, "reports"), locale);
  const frozen = Option.getOrNull(decodeStoredV4(fieldOf(byLocale, "4")));
  if (
    frozen === null ||
    frozen.id !== scan.id ||
    frozen.domain !== v3.domain ||
    frozen.methodology_version !== scan.methodology_version
  ) {
    return null;
  }
  // Older code counted a check that does not apply as failed in the stored
  // summary. After a failed gate no check is corrected.
  return frozen.access_gate.passed === false || v3.stage_summary === undefined
    ? frozen
    : { ...frozen, stage_summary: v3.stage_summary };
};

/**
 * Builds the 4.0 report of a stored scan under `2027-01`. It fails with
 * `InvalidPublicDomain` only when the domain has no host. A result that does
 * not decode with the contract schema is a defect of this module; the tests
 * decode every built report.
 */
export const buildV4 = (
  builder: ReportBuilder,
  dependencies: ReportDependencies,
  scan: StoredScan,
  domain: string,
  options: { readonly locale?: Locale } = {},
): Result.Result<ReportV4, InvalidPublicDomain> =>
  Result.map(builder.buildV3(scan, domain, { locale: options.locale ?? "en" }), (v3): ReportV4 => {
    const frozen = frozenV4(scan, v3, options.locale ?? "en");
    if (frozen !== null) {
      return withoutEvidenceBehindGate(frozen);
    }
    const evidence = storedEvidence(scan);
    const surfaces = storedSurfaces(scan);
    const headline = scoreHeadline(version202701, evidence, surfaces);
    const context: Context = {
      dependencies,
      locale: options.locale ?? "en",
      target: "site",
      scores: headline.checkpoints,
      adoption: headline.bonus.adoption_percentage,
      stored: storedCheckpoints(scan),
      usage: storedUsage(scan),
      detailPrefix: detailPrefixOf(dependencies),
      fillVerify: (verify) => fillVerify(verify, v3.domain),
      siteText: identity,
    };
    const categories = Arr.map(headline.categories, (category) => categoryOf(context, category));
    return withoutEvidenceBehindGate({
      schema_version: "4",
      contract_version: "4.0",
      methodology_version: methodology202701,
      outcome: headline.outcome,
      overall_score: headline.overall_score,
      letter_grade: headline.letter_grade === null ? null : gradeOf(headline.letter_grade),
      grade_bands: Arr.map(version202701.gradeBands, ([min_score, grade]) => ({
        grade: gradeOf(grade),
        min_score,
      })),
      access_gate: accessGateOf(context),
      categories,
      panels: panelsOf(context),
      issues: issuesOf(categories, evidence, surfaces),
      profiles: profilesOf(headline),
      ...sharedParts(v3),
    });
  });

const grades = ["A", "B", "C", "D", "F"] as const;

/** A grade of the bands of 2027-01. The version data holds only these five. */
const gradeOf = (grade: string): (typeof grades)[number] =>
  Arr.findFirst(grades, (known) => known === grade).pipe((found) =>
    found._tag === "Some" ? found.value : "F",
  );

const profileOf = (
  profile: HeadlineScore["profiles"]["ai_search_visibility"],
): ReportV4["profiles"]["ai_search_visibility"] => ({
  score: profile.score,
  grade: profile.grade === null ? null : gradeOf(profile.grade),
  state: profile.state,
});

/** The retired ids of 2027-01 with their replacement, for the catalog and the checkpoint pages. */
export const retiredUnder202701: ReadonlyMap<string, string | null> = retired202701;
