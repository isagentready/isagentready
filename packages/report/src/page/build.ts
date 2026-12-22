/**
 * Builds the page report `page-1` of a stored page scan
 * (docs/architecture/page-scans.md, "API and MCP shapes").
 *
 * The outcome, the page score and the category percentages are the stored
 * numbers: the builder derives none of them. It reads the evidence for the
 * texts, for the points of each checkpoint and for the order of the issues.
 *
 * The page score is a proposal. The caller says whether the report shows it.
 * With `withheld`, the report has no page score, no percentage, no score band
 * and no score impact, and each other part stays the same. The points of the
 * checkpoints stay, so a reader who knows the rule can calculate the score.
 */
import { headlineCategoryLabels, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { pageImpact, scorePage } from "@isagentready/scanner/page-scoring";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import { gateReasonOf } from "../access-gate.ts";
import type { ReportDependencies } from "../build.ts";
import { storedCheckpoints, storedEvidence } from "../generation.ts";
import {
  byGain,
  checkpointsOf,
  type CheckpointV4,
  type Context,
  detailPrefixOf,
  isIssue,
  issueOf,
  type IssueV4,
  panelsOf,
  safeReason,
  storedUsage,
  textOf,
  usageStatuses,
} from "../parts-v4.ts";
import { latestPath, type Locale } from "../routes.ts";
import { boundedText, limits, lineText } from "../site-text.ts";
import type { StoredCheckpoint } from "../stored-scan.ts";
import { pageGateOf } from "./access-gate.ts";
import type { PageCheckpoint, PageReport, PageSiteBlock } from "./page-report.ts";
import { failedPageGate, gateId, publicUrlOf, type StoredPageScan } from "./stored-page-scan.ts";
import { pageExpected, pageText, pageVerify } from "./texts.ts";

type Checkpoint = typeof PageCheckpoint.Type;
type Category = PageReport["categories"][number];

/** What the caller supplies to the builder. */
export interface PageReportDependencies extends ReportDependencies {
  /** The public host, for the absolute URLs. */
  readonly host: string;
}

/** The newest completed site scan of the domain. The report adds its URL. */
export type PageSite = Omit<typeof PageSiteBlock.Type, "report_url">;

export interface PageReportOptions {
  readonly locale: Locale;
  readonly site: PageSite | null;
  readonly score: "shown" | "withheld";
}

/** The stable ids of the page checkpoints of the version. */
const pageIds: ReadonlySet<string> = new Set(
  Arr.flatMap(version202701.checkpoints, ({ scope, stableId }) =>
    scope === "page" ? [stableId] : [],
  ),
);

const minimumOf = (grade: string): number =>
  Option.match(
    Arr.findFirst(version202701.gradeBands, ([, name]) => name === grade),
    { onNone: () => 0, onSome: ([minimum]) => minimum },
  );

/** The colour bands of the page score: B and higher, C, and lower. */
const scoreBands: NonNullable<PageReport["score_bands"]> = [
  { band: "good", min_score: minimumOf("B") },
  { band: "fair", min_score: minimumOf("C") },
  { band: "poor", min_score: 0 },
];

const maxUrlLength = 2048;

/** The URL after the redirects. The decoder refuses a document without a valid one. */
const finalUrl = ({ final_url, url }: StoredPageScan["scan"]): string =>
  boundedText(
    Option.getOrElse(publicUrlOf(final_url), () => url),
    maxUrlLength,
  );

/** A text on one line, inside its limit. */
const line = (value: string, limit: number): string => boundedText(lineText(value), limit);

const optionalLine = (value: string | null, limit: number): string | null =>
  value === null ? null : line(value, limit);

/**
 * The checkpoint for a page: its scope, the page texts, and bounds on each
 * text of the site. A recommendation keeps its line breaks: `pageRows` and
 * `siteText` made its site values safe.
 */
const pageCheckpoint = (checkpoint: CheckpointV4, locale: Locale): Checkpoint => ({
  ...checkpoint,
  scope: "page",
  name: line(checkpoint.name, limits.name),
  details: optionalLine(checkpoint.details, limits.details),
  recommendation:
    checkpoint.recommendation === null
      ? null
      : boundedText(checkpoint.recommendation, limits.recommendation),
  why: optionalLine(checkpoint.why, limits.why),
  fix: {
    ...checkpoint.fix,
    steps: Arr.map(checkpoint.fix.steps, (step) => ({ ...step, action: pageText(step.action) })),
  },
  failure:
    checkpoint.failure === null
      ? null
      : {
          ...checkpoint.failure,
          reason_code: safeReason(checkpoint.failure.reason_code) ?? "unspecified",
          message: optionalLine(checkpoint.failure.message, limits.details),
          expected:
            checkpoint.failure.expected === null
              ? null
              : pageExpected(checkpoint.failure.expected, locale),
        },
});

const pageCheckpoints = (
  { locale }: Context,
  checkpoints: ReadonlyArray<CheckpointV4>,
): ReadonlyArray<Checkpoint> =>
  Arr.map(
    Arr.filter(checkpoints, ({ checkpoint_id }) => pageIds.has(checkpoint_id)),
    (checkpoint) => pageCheckpoint(checkpoint, locale),
  );

/** The issues by their effect on the page score, then by potential gain, then by stable id. */
const byImpact: Order.Order<IssueV4> = Order.combine(
  Order.mapInput(
    Order.flip(Order.Number),
    (issue: IssueV4) => issue.score_impact?.exact_score_delta ?? 0,
  ),
  byGain,
);

/**
 * The effect of one checkpoint on the shown page score. `null` without a page
 * score, and for evidence that does not give the stored page score. Also
 * `null` when a pass lowers the score: a pass of 3.1 can bring the points of
 * the Interaction category into the score.
 */
const impactOn = (
  score: number | null,
  scan: StoredPageScan,
  stableId: string,
): IssueV4["score_impact"] => {
  const rule = Arr.findFirst(version202701.checkpoints, (entry) => entry.stableId === stableId);
  const impact =
    score === null || Option.isNone(rule)
      ? null
      : pageImpact(version202701, storedEvidence(scan), scan.scan.surfaces, rule.value.id);
  return impact === null || impact.score_before !== score || impact.score_delta < 0
    ? null
    : { ...impact, exact_score_delta: impact.score_delta };
};

const issuesOf = (
  scan: StoredPageScan,
  categories: ReadonlyArray<Category>,
  score: number | null,
): ReadonlyArray<IssueV4> =>
  Arr.sort(
    Arr.flatMap(categories, (category) =>
      Arr.map(Arr.filter(category.checkpoints, isIssue), (checkpoint) =>
        issueOf(category.id, checkpoint, impactOn(score, scan, checkpoint.checkpoint_id)),
      ),
    ),
    byImpact,
  );

const categoriesOf = (
  context: Context,
  { category_scores }: StoredPageScan["scan"],
  isShown: boolean,
): ReadonlyArray<Category> =>
  Arr.flatMap(version202701.categories, ({ id, weight }) => {
    const stored = Arr.findFirst(category_scores, (entry) => entry.id === id);
    return Option.isNone(stored)
      ? []
      : [
          {
            id,
            label: textOf(context, headlineCategoryLabels[id], null) ?? headlineCategoryLabels[id],
            weight,
            state: stored.value.state,
            percentage: isShown ? stored.value.percentage : null,
            unavailable_reason: stored.value.unavailable_reason,
            checkpoints: pageCheckpoints(
              context,
              checkpointsOf(context, (rule) => rule.role === "headline" && rule.category === id),
            ),
          },
        ];
  });

/** The parts of the report that come from the evidence. */
type Evidence = Pick<PageReport, "access_gate" | "categories" | "panels" | "issues">;

/**
 * The context with the failed gate as its only checkpoint. The scorer leaves
 * out a row with invalid points, and the last of two rows wins. The report of
 * a failed gate must depend on neither of them.
 */
const gateContext = (context: Context, failed: StoredCheckpoint): Context => ({
  ...context,
  stored: new Map([[gateId, failed]]),
  scores: [
    {
      id: gateId,
      role: "gate",
      category: null,
      status: "fail",
      measurement: "measured",
      share: 0,
      points: null,
      earned: null,
      applicable: true,
    },
  ],
});

const evidenceOf = (context: Context, scan: StoredPageScan, score: number | null): Evidence => {
  const categories = categoriesOf(context, scan.scan, score !== null);
  const failed = failedPageGate(scan.categories);
  if (failed !== undefined) {
    // The scanner read the page that blocked it, so no other checkpoint is a fact of the page.
    const gate = pageCheckpoints(
      context,
      checkpointsOf(gateContext(context, failed), ({ role }) => role === "gate"),
    )[0];
    return {
      access_gate: gate === undefined ? null : pageGateOf(context, failed, gate),
      categories: Arr.map(categories, (category) => ({
        ...category,
        state: "unavailable",
        percentage: null,
        unavailable_reason: gateReasonOf(failed),
        checkpoints: [],
      })),
      panels: [],
      issues: [],
    };
  }
  return {
    access_gate: null,
    categories,
    panels: Arr.map(panelsOf(context), (panel) => ({
      ...panel,
      adoption_percentage: null,
      checkpoints: pageCheckpoints(context, panel.checkpoints),
    })),
    issues: issuesOf(scan, categories, score),
  };
};

/** The usage preferences with a known status. A key such as `constructor` is no status. */
const pageUsage = (stored: StoredPageScan): Context["usage"] =>
  new Map(
    Arr.filter(
      Array.from(storedUsage({ training_exposure: stored.usage_preferences })),
      ([, { status }]) => typeof status === "string" && Rec.has(usageStatuses, status),
    ),
  );

/**
 * The stored checkpoints by id. A recommendation of the catalog keeps its
 * line breaks: it can hold a code example. Any other one goes on one line.
 */
const pageRows = ({ texts }: PageReportDependencies, stored: StoredPageScan): Context["stored"] =>
  new Map(
    Arr.map(Array.from(storedCheckpoints(stored)), ([id, row]) => {
      const { recommendation } = row;
      const isCatalogText =
        typeof recommendation !== "string" ||
        texts.lookup("scanner", "nl", recommendation) !== undefined;
      return [
        id,
        isCatalogText ? row : { ...row, recommendation: lineText(recommendation) },
      ] as const;
    }),
  );

/** Builds the report of a completed page scan for the locale of the request. */
export const buildPageReport = (
  dependencies: PageReportDependencies,
  stored: StoredPageScan,
  options: PageReportOptions,
): PageReport => {
  const { host } = dependencies;
  const { scan } = stored;
  const isShown = options.score === "shown";
  const score = isShown && scan.outcome.status === "scored" ? scan.page_score : null;
  const context: Context = {
    dependencies,
    locale: options.locale,
    target: "page",
    scores: scorePage(version202701, storedEvidence(stored), scan.surfaces).checkpoints,
    adoption: null,
    stored: pageRows(dependencies, stored),
    usage: pageUsage(stored),
    detailPrefix: detailPrefixOf(dependencies),
    fillVerify: (verify, stableId) => pageVerify(verify, stableId, options.locale, scan, host),
    siteText: lineText,
  };
  const reportUrl = (domain: string): string =>
    `https://${host}${latestPath(options.locale, domain)}`;
  return {
    schema_version: "page-1",
    id: scan.id,
    status: scan.status,
    methodology_version: scan.methodology_version,
    target: {
      url: scan.url,
      final_url: finalUrl(scan),
      domain: scan.domain,
      path: scan.path,
    },
    outcome: scan.outcome,
    page_score: score,
    score_bands: isShown ? scoreBands : null,
    ...evidenceOf(context, stored, score),
    site:
      options.site === null
        ? null
        : { ...options.site, report_url: reportUrl(options.site.domain) },
    scanned_at: scan.completed_at,
    report_url: `${reportUrl(scan.domain)}/pages/${scan.id}`,
  };
};
