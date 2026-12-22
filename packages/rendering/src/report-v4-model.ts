/**
 * The input of the PDF report and the OG image of a report 4.0 (methodology
 * `2027-01`). Every text of the report passes `plainText` here, with a bound
 * per field, so the templates hold no raw value. Each color comes from a
 * fixed table: a value of the report only selects a table entry.
 */
import type { ReportV4 } from "@isagentready/report/next/report-v4";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import { TEXT_BOUNDS } from "./report-model.ts";
import { plainText } from "./text.ts";
import type { RenderTexts } from "./texts.ts";

export type HeadlineCategoryId = ReportV4["categories"][number]["id"];
export type PanelId = ReportV4["panels"][number]["id"];
export type CheckpointStatusV4 = ReportV4["categories"][number]["checkpoints"][number]["status"];
export type CategoryStateV4 = ReportV4["categories"][number]["state"];
export type AccessReason = "access_challenge" | "access_blocked" | "access_error";
export type ProfileIdV4 = keyof ReportV4["profiles"];

/** The color band of a score: the two highest grade bands, the third band, the bands below. */
export type Tone = "high" | "mid" | "low" | "none";

export interface CheckpointRowV4 {
  readonly name: string;
  readonly status: CheckpointStatusV4;
  /** `null` when the checkpoint has no points (a panel without points, or no measurement). */
  readonly points: { readonly score: number; readonly max: number } | null;
  readonly details: string;
}

export interface CategoryV4 {
  readonly id: HeadlineCategoryId;
  readonly label: string;
  readonly weight: number;
  readonly state: CategoryStateV4;
  readonly percentage: number | null;
  readonly grade: string | null;
  readonly tone: Tone;
  readonly reason: ReportV4["categories"][number]["unavailable_reason"];
  readonly checkpoints: ReadonlyArray<CheckpointRowV4>;
}

export interface PanelV4 {
  readonly id: PanelId;
  readonly label: string;
  readonly note: string;
  readonly adoption: number | null;
  readonly checkpoints: ReadonlyArray<CheckpointRowV4>;
}

export interface ActionV4 {
  readonly name: string;
  readonly category: HeadlineCategoryId;
  readonly categoryLabel: string;
  readonly status: "fail" | "partial";
  /** The exact change of the headline score, rounded; `null` when the scan has no score. */
  readonly gain: number | null;
  /** The checkpoint points lost for this issue. */
  readonly potentialGain: number;
  readonly recommendation: string;
  readonly fixSummary: string;
  readonly fixSteps: ReadonlyArray<string>;
  readonly verifyCommand: string;
}

/** Severity level of lost points on a category row. */
export type LostSeverity = "none" | "minor" | "mid" | "high";

/** This function classifies rounded lost points so tiny losses do not render as errors. */
export const lostSeverity = (lost: number | null): LostSeverity => {
  if (lost === null) {
    return "none";
  }
  const rounded = Math.round(lost * 10) / 10;
  if (rounded < 0.05) {
    return "none";
  }
  if (rounded < 2) {
    return "minor";
  }
  return rounded < 5 ? "mid" : "high";
};

export type OutcomeV4Model =
  | { readonly _tag: "Scored"; readonly score: number; readonly grade: string }
  | { readonly _tag: "NotMeasurable"; readonly reason: AccessReason }
  | { readonly _tag: "Incomplete" };

export type RobotsValue = "pass" | "partial" | "fail" | "unknown";

/** The site that shows the report. WebMCP Audit shows the Agent interfaces score as its headline. */
export type ReportSite = "isagentready" | "webmcpaudit";

/**
 * The score of the outcome: the site score, or one category as on WebMCP
 * Audit. `label` names that category in the locale of the report.
 */
export type HeadlineV4 =
  | { readonly _tag: "Site" }
  | {
      readonly _tag: "Category";
      readonly id: HeadlineCategoryId;
      readonly label: string;
      /**
       * Why a scored scan has no score for the category: it does not apply,
       * or it is unavailable. `null` when the category has a score, or when
       * the scan itself has no score: then the outcome of the scan applies.
       */
      readonly unscored: "not_applicable" | "unavailable" | null;
    };

export interface ReportV4Model {
  readonly domain: string;
  readonly methodologyVersion: string;
  readonly scannedAt: string | null;
  /** The score that `outcome` shows. A category headline shows no change of the site score. */
  readonly headline: HeadlineV4;
  readonly outcome: OutcomeV4Model;
  readonly tone: Tone;
  readonly bands: ReadonlyArray<{
    readonly grade: string;
    readonly min: number;
    readonly tone: Tone;
  }>;
  readonly gate: {
    readonly passed: boolean | null;
    readonly checkpoint: CheckpointRowV4 | null;
    readonly recommendation: string;
    /** What stopped the scanner, in the locale of the report; empty unless the gate failed. */
    readonly blocker: string;
    /** The one remedy of a failed gate, in the locale of the report; empty unless the gate failed. */
    readonly remedy: string;
    readonly robots: ReadonlyArray<{
      readonly key: "robots_txt" | "ai_crawler_directives";
      readonly value: RobotsValue;
    }>;
    /**
     * The robots.txt groups that AI crawlers follow, as robots.txt lines. A
     * comment line names the crawlers of each group. Each line is cleaned and
     * bounded on its own.
     */
    readonly robotsGroups: ReadonlyArray<ReadonlyArray<string>>;
  };
  readonly categories: ReadonlyArray<CategoryV4>;
  readonly panels: ReadonlyArray<PanelV4>;
  readonly actions: ReadonlyArray<ActionV4>;
  /**
   * What orders the actions: the site score impact when an issue has one,
   * else the checkpoint points. An incomplete scan has no score impact.
   */
  readonly actionOrder: "score_impact" | "checkpoint_points";
  readonly profiles: ReadonlyArray<{
    readonly id: ProfileIdV4;
    readonly score: number | null;
    readonly grade: string | null;
    readonly state: CategoryStateV4;
  }>;
  /** Headline checkpoints of the categories that apply, with a pass, partial or fail. */
  readonly assessed: number;
  /** Headline checkpoints without a measurement. */
  readonly notMeasured: number;
}

const ACTION_LIMIT = 10;
const FIX_STEP_LIMIT = 5;
/** Generous bounds for report 4.0 fields so real prose is never cut mid-word. */
const V4_BOUNDS = {
  details: 600,
  fixStep: 400,
  verifyCommand: 1000,
} as const;
const PROFILE_IDS: ReadonlyArray<ProfileIdV4> = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
];

/** The complete command, or the empty string: a shell cannot run a part of a command. */
const completeCommand = (command: string | null): string =>
  command === null || command.length > V4_BOUNDS.verifyCommand
    ? ""
    : plainText(command, V4_BOUNDS.verifyCommand);

const integer = (value: number | null): number | null =>
  value !== null && Number.isFinite(value) ? Math.round(value) : null;

/**
 * The tone of a score from the grade bands of the report: the two highest
 * bands are `high`, the third is `mid`, every lower score is `low`. Under
 * `2027-01` this gives green from 75 and orange from 60.
 */
export const toneOf = (score: number | null, bands: ReportV4["grade_bands"]): Tone => {
  if (score === null) {
    return "none";
  }
  const minimums = Arr.sort(
    Arr.map(bands, (band) => band.min_score),
    Order.flip(Order.Number),
  );
  const high = minimums[1];
  const mid = minimums[2];
  if (high === undefined || mid === undefined) {
    return "none";
  }
  return score >= high ? "high" : score >= mid ? "mid" : "low";
};

const accessReason = (reason: ReportV4["outcome"]["reason"]): AccessReason =>
  reason === "access_challenge" || reason === "access_blocked" ? reason : "access_error";

/** A `%{name}` binding that the report builder did not fill. */
const UNFILLED = /%\{\w+\}/;

/**
 * The details of a checkpoint. A text with an unfilled binding of its
 * template reads as a defect, so the report shows no details for it.
 */
const detailsOf = (details: string | null): string => {
  const text = plainText(details, V4_BOUNDS.details);
  return UNFILLED.test(text) ? "" : text;
};

const checkpointRow = (
  checkpoint: ReportV4["categories"][number]["checkpoints"][number],
): CheckpointRowV4 => {
  const score = integer(checkpoint.score);
  const max = integer(checkpoint.max_score);
  return {
    name: plainText(checkpoint.name, TEXT_BOUNDS.checkpointName),
    status: checkpoint.status,
    points:
      score === null || max === null || max === 0 || checkpoint.status === "not_measured"
        ? null
        : { score: Math.max(score, 0), max },
    details: detailsOf(checkpoint.details),
  };
};

/** The robots.txt lines of one group: the crawlers as a comment, the user agent and the rules. */
const robotsLines = (
  group: NonNullable<ReportV4["access_gate"]["robots_policy"]>["groups"][number],
): ReadonlyArray<string> =>
  Arr.map(
    [
      `# ${Arr.join(group.agents, ", ")}`,
      ...(group.user_agent === null ? [] : [`User-agent: ${group.user_agent}`]),
      ...Arr.map(
        group.directives,
        (rule) => `${rule.directive === "allow" ? "Allow" : "Disallow"}: ${rule.path}`,
      ),
      ...(group.truncated ? ["# ..."] : []),
    ],
    (line) => plainText(line, TEXT_BOUNDS.recommendation),
  );

const robotsValue = (value: unknown): RobotsValue =>
  value === "pass" || value === "partial" || value === "fail" ? value : "unknown";

const byGainDesc: Order.Order<ReportV4["issues"][number]> = Order.combine(
  Order.flip(
    Order.mapInput(
      Order.Number,
      (issue: ReportV4["issues"][number]) => issue.score_impact?.exact_score_delta ?? 0,
    ),
  ),
  Order.flip(
    Order.mapInput(Order.Number, (issue: ReportV4["issues"][number]) => issue.potential_gain),
  ),
);

const byStepOrder = Order.mapInput(
  Order.Number,
  (step: ReportV4["issues"][number]["fix"]["steps"][number]) => step.order,
);

const fixStepsOf = (steps: ReportV4["issues"][number]["fix"]["steps"]): ReadonlyArray<string> =>
  Arr.filter(
    Arr.map(Arr.take(Arr.sort(steps, byStepOrder), FIX_STEP_LIMIT), (step) =>
      plainText(step.action, V4_BOUNDS.fixStep),
    ),
    (action) => action !== "",
  );

/** The category that WebMCP Audit shows as its headline. */
const INTERFACES: HeadlineCategoryId = "agent_interfaces";

/**
 * The score and the grade of the headline. On WebMCP Audit this is the Agent
 * interfaces category, the same score as the report page of that site.
 */
const headlineFigures = (
  report: ReportV4,
  site: ReportSite,
): {
  readonly headline: HeadlineV4;
  readonly score: number | null;
  readonly grade: string | null;
} => {
  if (site === "isagentready") {
    return {
      headline: { _tag: "Site" },
      score: report.outcome.status === "scored" ? integer(report.overall_score) : null,
      grade: report.letter_grade,
    };
  }
  const category = Arr.findFirst(report.categories, (item) => item.id === INTERFACES);
  // The report page shows the category score only for a scored scan.
  const scored = Option.filter(
    category,
    (item) => report.outcome.status === "scored" && item.state === "scored",
  );
  const state = Option.match(category, {
    onNone: () => "unavailable" as const,
    onSome: (item) => item.state,
  });
  return {
    headline: {
      _tag: "Category",
      id: INTERFACES,
      unscored: report.outcome.status !== "scored" || state === "scored" ? null : state,
      label: plainText(
        Option.match(category, { onNone: () => null, onSome: (item) => item.label }),
        TEXT_BOUNDS.categoryLabel,
      ),
    },
    score: Option.match(scored, { onNone: () => null, onSome: (item) => integer(item.percentage) }),
    grade: Option.match(scored, { onNone: () => null, onSome: (item) => item.grade }),
  };
};

/**
 * Builds the model of the PDF report and the OG image of a report 4.0. On
 * WebMCP Audit the outcome shows the Agent interfaces score, and the actions
 * show no change of the site score.
 */
export const reportV4Model = (
  report: ReportV4,
  site: ReportSite = "isagentready",
): ReportV4Model => {
  const figures = headlineFigures(report, site);
  const score = figures.score;
  const outcome: OutcomeV4Model =
    report.outcome.status === "not_measurable"
      ? { _tag: "NotMeasurable", reason: accessReason(report.outcome.reason) }
      : score !== null && figures.grade !== null
        ? { _tag: "Scored", score, grade: figures.grade }
        : { _tag: "Incomplete" };
  const headline = outcome._tag === "Scored" ? outcome.score : null;
  const siteGains = outcome._tag === "Scored" && figures.headline._tag === "Site";
  const categories = Arr.map(report.categories, (category): CategoryV4 => ({
    id: category.id,
    label: plainText(category.label, TEXT_BOUNDS.categoryLabel),
    weight: Math.max(category.weight, 0),
    state: category.state,
    percentage: category.state === "scored" ? integer(category.percentage) : null,
    grade: category.state === "scored" ? category.grade : null,
    tone: toneOf(
      category.state === "scored" ? integer(category.percentage) : null,
      report.grade_bands,
    ),
    reason: category.unavailable_reason,
    checkpoints: Arr.map(category.checkpoints, checkpointRow),
  }));
  const labels = new Map(Arr.map(categories, (category) => [category.id, category.label] as const));
  const headlineCheckpoints = Arr.flatMap(report.categories, (category) =>
    category.state === "not_applicable" ? [] : category.checkpoints,
  );
  const gate = report.access_gate;
  const policy = gate.robots_policy;
  return {
    domain: plainText(report.domain, TEXT_BOUNDS.domain),
    methodologyVersion: plainText(report.methodology_version, TEXT_BOUNDS.methodology),
    scannedAt: report.scanned_at,
    headline: figures.headline,
    outcome,
    tone: toneOf(headline, report.grade_bands),
    bands: Arr.map(
      Arr.sort(
        report.grade_bands,
        Order.mapInput(Order.Number, (band: ReportV4["grade_bands"][number]) => band.min_score),
      ),
      (band) => ({
        grade: band.grade,
        min: band.min_score,
        tone: toneOf(band.min_score, report.grade_bands),
      }),
    ),
    gate: {
      passed: gate.passed,
      checkpoint: gate.checkpoint === null ? null : checkpointRow(gate.checkpoint),
      recommendation: plainText(
        gate.checkpoint?.recommendation ?? null,
        TEXT_BOUNDS.recommendation,
      ),
      blocker: plainText(gate.blocker?.message.text ?? null, TEXT_BOUNDS.recommendation),
      remedy: plainText(gate.remedy?.message.text ?? null, TEXT_BOUNDS.recommendation),
      robots:
        policy === null
          ? []
          : Arr.flatMap(["robots_txt", "ai_crawler_directives"] as const, (key) => {
              const status = policy[key];
              return status === null ? [] : [{ key, value: robotsValue(status) }];
            }),
      robotsGroups: policy === null ? [] : Arr.map(policy.groups, robotsLines),
    },
    categories,
    panels: Arr.map(report.panels, (panel) => ({
      id: panel.id,
      label: plainText(panel.label, TEXT_BOUNDS.categoryLabel),
      note: plainText(panel.note, TEXT_BOUNDS.recommendation),
      adoption: integer(panel.adoption_percentage),
      checkpoints: Arr.map(panel.checkpoints, checkpointRow),
    })),
    // A not-measurable scan read a challenge or an error page, not the site:
    // its issues describe that page, so the report shows none of them.
    actions:
      outcome._tag === "NotMeasurable"
        ? []
        : Arr.map(
            Arr.take(Arr.sort(report.issues, byGainDesc), ACTION_LIMIT),
            (issue): ActionV4 => ({
              name: plainText(issue.name, TEXT_BOUNDS.checkpointName),
              category: issue.category,
              categoryLabel: labels.get(issue.category) ?? "",
              status: issue.status,
              gain: siteGains ? integer(issue.score_impact?.score_delta ?? null) : null,
              potentialGain: Math.max(integer(issue.potential_gain) ?? 0, 0),
              recommendation: plainText(issue.recommendation, TEXT_BOUNDS.recommendation),
              fixSummary: plainText(issue.fix.summary, TEXT_BOUNDS.recommendation),
              fixSteps: fixStepsOf(issue.fix.steps),
              verifyCommand: completeCommand(issue.verify.command),
            }),
          ),
    actionOrder: Arr.some(report.issues, (issue) => (issue.score_impact ?? null) !== null)
      ? "score_impact"
      : "checkpoint_points",
    profiles: Arr.map(PROFILE_IDS, (id) => {
      const profile = report.profiles[id];
      return {
        id,
        score: profile.state === "scored" ? integer(profile.score) : null,
        grade: profile.state === "scored" ? profile.grade : null,
        state: profile.state,
      };
    }),
    assessed: Arr.filter(
      headlineCheckpoints,
      (checkpoint) =>
        checkpoint.status === "pass" ||
        checkpoint.status === "partial" ||
        checkpoint.status === "fail",
    ).length,
    notMeasured: Arr.filter(
      Arr.flatMap(report.categories, (category) => category.checkpoints),
      (checkpoint) => checkpoint.status === "not_measured",
    ).length,
  };
};

/** The categories that apply: a category that does not apply has no axis and no bar. */
export const applicableCategories = (model: ReportV4Model): ReadonlyArray<CategoryV4> =>
  Arr.filter(model.categories, (category) => category.state !== "not_applicable");

/** The steps of an agent that the headline categories group into: Find, Read and Act. */
export const STEP_IDS = ["find", "read", "act"] as const;
export type StepId = (typeof STEP_IDS)[number];

/**
 * The categories of each step. The result view groups the categories the same
 * way: the step of the agent that most of their checkpoints test.
 */
const STEP_CATEGORIES: Readonly<Record<StepId, ReadonlyArray<HeadlineCategoryId>>> = {
  find: ["access_discovery"],
  read: ["readable_content"],
  act: ["interaction", "agent_interfaces"],
};

const TONE_RANK: Readonly<Record<Tone, number>> = { low: 0, mid: 1, high: 2, none: 3 };

/** The lowest tone of a set: a step shows the colour of its weakest category. */
const lowestTone = (tones: ReadonlyArray<Tone>): Tone =>
  Arr.reduce(tones, "none", (lowest: Tone, tone: Tone) =>
    TONE_RANK[tone] < TONE_RANK[lowest] ? tone : lowest,
  );

export interface JourneyStep {
  readonly id: StepId;
  /** The categories of the step that apply, in the order of the report. */
  readonly categories: ReadonlyArray<CategoryV4>;
  readonly tone: Tone;
}

/** The three scored steps of the journey, after the access gate ("Get in"). */
export const journeySteps = (model: ReportV4Model): ReadonlyArray<JourneyStep> =>
  Arr.map(STEP_IDS, (id) => {
    const categories = Arr.filter(applicableCategories(model), (category) =>
      Arr.contains(STEP_CATEGORIES[id], category.id),
    );
    return { id, categories, tone: lowestTone(Arr.map(categories, (category) => category.tone)) };
  });

/**
 * The value of a step: the percentage of each category that applies, a dash
 * for one without a score, and `notAvailable` when no category applies.
 */
export const stepValue = (step: JourneyStep, notAvailable: string): string =>
  step.categories.length === 0
    ? notAvailable
    : Arr.join(
        Arr.map(step.categories, (category) =>
          category.percentage === null ? "–" : String(category.percentage),
        ),
        " · ",
      );

/** The step of a category. */
export const stepOf = (id: HeadlineCategoryId): StepId =>
  id === "access_discovery" ? "find" : id === "readable_content" ? "read" : "act";

export interface CompositionPart {
  readonly category: CategoryV4;
  readonly step: StepId;
  /** The points of the category in the 100 points of the headline: its share of the weights. */
  readonly points: number;
  /** The points that the category loses; `null` without a percentage. */
  readonly lost: number | null;
}

/**
 * How the headline score is built: each scored category holds its share of
 * 100 points, and loses the part that its percentage misses. A category
 * that does not apply or is unavailable has no share: the scoring leaves its
 * weight out of the sum.
 */
export const composition = (model: ReportV4Model): ReadonlyArray<CompositionPart> => {
  const categories = Arr.filter(model.categories, (category) => category.state === "scored");
  const total = Arr.reduce(categories, 0, (sum, category) => sum + category.weight);
  return Arr.map(categories, (category) => {
    const points = total === 0 ? 0 : (100 * category.weight) / total;
    return {
      category,
      step: stepOf(category.id),
      points,
      lost: category.percentage === null ? null : (points * (100 - category.percentage)) / 100,
    };
  });
};

const ROBOTS_TONE: Readonly<Record<RobotsValue, Tone>> = {
  pass: "high",
  partial: "mid",
  fail: "low",
  unknown: "none",
};

/** The tone of a robots.txt fact: allowed is good, restricted is a warning, blocked is bad. */
export const robotsTone = (value: RobotsValue): Tone => ROBOTS_TONE[value];

/** One band of the grade scale, with the score marked. */
export interface GradeRange {
  readonly grade: string;
  readonly min: number;
  readonly end: number;
  readonly tone: Tone;
  /** The band that holds the score. */
  readonly current: boolean;
  /** The short label: the grade, and its minimum when it is above 0 ("C 60+"). */
  readonly label: string;
}

/** The bands of the grade scale from low to high, with the band of the score marked. */
export const gradeRanges = (model: ReportV4Model, score: number): ReadonlyArray<GradeRange> =>
  Arr.map(model.bands, (band, index) => {
    const end = model.bands[index + 1]?.min ?? 100;
    return {
      grade: band.grade,
      min: band.min,
      end,
      tone: band.tone,
      current: score >= band.min && (score < end || end === 100),
      label: band.min === 0 ? band.grade : `${band.grade} ${band.min}+`,
    };
  });

/** The heading of an outcome without a score: the scan has none, or the headline category has none. */
export const unscoredHeading = (model: ReportV4Model, texts: RenderTexts): string =>
  model.headline._tag === "Category" && model.headline.unscored !== null
    ? model.headline.unscored === "not_applicable"
      ? texts.profileNotApplicable
      : texts.v4.notScored
    : texts.scoreUnavailable;
