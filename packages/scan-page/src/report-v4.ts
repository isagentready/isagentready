import {
  AccessGateV4,
  CheckpointV4,
  HeadlineCategoryId,
  HeadlineCategoryV4,
  IssueV4,
  PanelV4,
  ReportV4,
} from "@isagentready/report/next/report-v4";
import { categoryComposition } from "@isagentready/report/next/composition";
import { stepOfHeadlineCategory, version202701 } from "@isagentready/scanner/methodology-2027-01";
import { fillVerify } from "@isagentready/report/routes";
import { Fix, FixStep } from "@isagentready/report/schema";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { boundedOptional, boundedText, limits } from "./text.ts";

const omittedCheckpointFields = ["failure", "lifecycle", "stage", "strength"] as const;
/**
 * The kind of the code of a fix step, for the title of its code block. The
 * catalog gives a language; a step in plain text gets its kind from the
 * checkpoint (a robots.txt rule, an HTTP header or a DNS record).
 */
const CodeKind = Schema.Literals([
  "json",
  "html",
  "nginx",
  "markdown",
  "xml",
  "javascript",
  "robots_txt",
  "http_headers",
  "dns_record",
  "text",
]);
type CodeKind = typeof CodeKind.Type;

const textKinds: Readonly<Record<string, CodeKind>> = {
  "ia.ai-crawler-directives": "robots_txt",
  "ia.common-crawl-presence": "robots_txt",
  "ia.content-usage": "robots_txt",
  "ia.robots-txt": "robots_txt",
  "ia.training-crawler-blocking": "robots_txt",
  "ia.xml-sitemap": "robots_txt",
  "ia.api-rate-limits": "http_headers",
  "ia.developer-docs-link": "http_headers",
  "ia.link-headers": "http_headers",
  "ia.markdown-negotiation": "http_headers",
  "ia.dns-aid": "dns_record",
};

const codeKindOf = (checkpointId: string, language: string | null): CodeKind => {
  switch (language) {
    case "json":
    case "html":
    case "nginx":
    case "markdown":
    case "xml":
    case "javascript":
      return language;
    default:
      return textKinds[checkpointId] ?? "text";
  }
};

const FixStepView = FixStep.mapFields((fields) => ({
  ...fields,
  code_kind: Schema.NullOr(CodeKind),
}));

export const Checkpoint = CheckpointV4.mapFields((fields) => ({
  ...Struct.omit(fields, omittedCheckpointFields),
  fix: Fix.mapFields((fix) => ({ ...fix, steps: Schema.Array(FixStepView) })),
  /** The message of the reason code, in the locale of the report. Never the code itself. */
  reason: Schema.NullOr(Schema.String),
}));
const issueFields = [
  "checkpoint_id",
  "name",
  "status",
  "priority",
  "category",
  "score_impact",
  "evidence",
  "recommendation",
] as const;

/** An issue of the page of a page scan. */
export const PageIssueView = IssueV4.mapFields(Struct.pick(issueFields));

/**
 * An issue of the scan page of a site. The page does not show `potential_gain`. The web Worker of
 * an earlier release requires it, and it reads this API during a deploy and after its rollback.
 */
const SiteIssueView = IssueV4.mapFields(Struct.pick([...issueFields, "potential_gain"]));

/** A step of the agent journey and the headline categories that it groups. */
const JourneyStepId = Schema.Literals(["find", "read", "act"]);

export const JourneyStepView = Schema.Struct({
  step: JourneyStepId,
  categories: Schema.Array(HeadlineCategoryId),
  /** The passed checkpoints of the scored categories of the step. */
  passed: Schema.Int,
  /** The checkpoints with pass, partial or fail of the scored categories of the step. */
  assessed: Schema.Int,
});
const headlineFields = [
  "id",
  "contract_version",
  "methodology_version",
  "overall_score",
  "letter_grade",
  "outcome",
  "grade_bands",
  "profiles",
] as const;
const checkpoints = Schema.Array(Checkpoint);
const gate = AccessGateV4.mapFields((fields) => ({
  ...fields,
  checkpoint: Schema.NullOr(Checkpoint),
}));

/** The fields of contract 4.0 that the scan page sends to the browser. */
export const ScanReportView = ReportV4.mapFields((fields) => ({
  ...Struct.pick(fields, headlineFields),
  issues: Schema.Array(SiteIssueView),
  access_gate: gate,
  categories: Schema.Array(
    HeadlineCategoryV4.mapFields((category) => ({
      ...category,
      checkpoints,
      /** The part of the headline score that the category holds, from 0 to 100. */
      share: Schema.NullOr(Schema.Finite),
      /** The points of the headline score that the category loses, to one decimal. */
      points_lost: Schema.NullOr(Schema.Finite),
    })),
  ),
  panels: Schema.Array(PanelV4.mapFields((panel) => ({ ...panel, checkpoints }))),
  journey: Schema.Array(JourneyStepView),
  /** The stable checkpoint ids of each readiness profile, for the profile filter. */
  profile_checkpoints: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  /** The bot protection that the WAF evidence of the scan found, or `null`. The provider is `null` when unknown. */
  bot_protection: Schema.NullOr(Schema.Struct({ provider: Schema.NullOr(Schema.String) })),
}));
export type ScanReportView = typeof ScanReportView.Type;

/** The message of the reason of a failing checkpoint, when it says more than the details. */
const reasonOf = (cp: typeof CheckpointV4.Type): string | null => {
  const message = cp.failure?.message ?? null;
  return cp.reason_code === null || message === null || message === "" || message === cp.details
    ? null
    : boundedText(message, limits.details);
};

/** The checkpoint with bounds on each text. Its verify texts must be ready for the reader. */
export const checkpointView = (cp: typeof CheckpointV4.Type): typeof Checkpoint.Type => ({
  ...Struct.omit(cp, omittedCheckpointFields),
  reason: reasonOf(cp),
  name: boundedText(cp.name, limits.name),
  details: boundedOptional(cp.details, limits.details),
  recommendation: boundedOptional(cp.recommendation, limits.recommendation),
  why: boundedOptional(cp.why, limits.why),
  detail_url: boundedText(cp.detail_url, limits.referenceUrl),
  references: Arr.map(cp.references, (reference) => ({
    title: boundedText(reference.title, limits.referenceTitle),
    url: boundedText(reference.url, limits.referenceUrl),
  })),
  fix: {
    ...cp.fix,
    summary: boundedText(cp.fix.summary, limits.recommendation),
    steps: Arr.map(cp.fix.steps, (step) => ({
      ...step,
      action: boundedText(step.action, limits.details),
      code_example: boundedOptional(step.code_example, limits.codeExample),
      code_kind: step.code_example === null ? null : codeKindOf(cp.checkpoint_id, step.language),
    })),
  },
  verify: {
    command: boundedOptional(cp.verify.command, limits.codeExample),
    expect: boundedOptional(cp.verify.expect, limits.details),
    rescan: boundedText(cp.verify.rescan, limits.codeExample),
  },
});

/** The checkpoint of a site report. Its verify texts hold a placeholder for the domain. */
const siteCheckpointView = (
  cp: typeof CheckpointV4.Type,
  domain: string,
): typeof Checkpoint.Type => {
  const view = checkpointView(cp);
  return { ...view, verify: fillVerify(view.verify, domain) };
};

const protocolIds = new Set(
  Arr.flatMap(version202701.checkpoints, (cp) =>
    cp.evidence === "agent_protocols" ? [cp.stableId] : [],
  ),
);

/** Select the protocol evidence from the frozen report for WebMCP Audit. */
export const protocolReport = (report: ReportV4): ReportV4 => {
  const categories = Arr.filter(
    report.categories,
    (category) => category.id === "agent_interfaces",
  );
  const categoryIds = new Set(
    Arr.flatMap(categories, (category) => Arr.map(category.checkpoints, (cp) => cp.checkpoint_id)),
  );
  return {
    ...report,
    categories,
    issues: Arr.filter(report.issues, (issue) => categoryIds.has(issue.checkpoint_id)),
    panels: Arr.flatMap(report.panels, (panel) => {
      const checkpoints = Arr.filter(panel.checkpoints, (cp) => protocolIds.has(cp.checkpoint_id));
      return checkpoints.length === 0 ? [] : [{ ...panel, checkpoints }];
    }),
  };
};

const assessedStatuses: ReadonlySet<string> = new Set(["pass", "partial", "fail"]);

interface JourneyCheckpoint {
  readonly status: string;
}

/** The parts of a category that decide its place in the journey. */
interface JourneyCategory {
  readonly id: ReportV4["categories"][number]["id"];
  readonly state: ReportV4["categories"][number]["state"];
  readonly checkpoints: ReadonlyArray<JourneyCheckpoint>;
}

/** The journey steps of the categories of a report, in step order. */
export const journeyOf = (report: {
  readonly categories: ReadonlyArray<JourneyCategory>;
}): ScanReportView["journey"] =>
  Arr.flatMap(JourneyStepId.literals, (step) => {
    const categories = Arr.filter(
      report.categories,
      (category) => stepOfHeadlineCategory[category.id] === step,
    );
    if (categories.length === 0) {
      return [];
    }
    const assessed = Arr.filter(
      Arr.flatMap(
        Arr.filter(categories, (category: JourneyCategory) => category.state === "scored"),
        (category: JourneyCategory) => category.checkpoints,
      ),
      (cp: JourneyCheckpoint) => assessedStatuses.has(cp.status),
    );
    return [
      {
        step,
        categories: Arr.map(categories, (category) => category.id),
        passed: Arr.filter(assessed, (cp: JourneyCheckpoint) => cp.status === "pass").length,
        assessed: assessed.length,
      },
    ];
  });

const stableIdOf: ReadonlyMap<string, string> = new Map(
  Arr.flatMap(version202701.checkpoints, (cp) => [
    [cp.id, cp.stableId] as const,
    [cp.stableId, cp.stableId] as const,
  ]),
);

const profileCheckpoints: Readonly<Record<string, ReadonlyArray<string>>> = Rec.map(
  version202701.profiles,
  (ids) =>
    Arr.flatMap(ids, (id) => {
      const stable = stableIdOf.get(id);
      return stable === undefined ? [] : [stable];
    }),
);

/** The bot protection of `access_blockers`, which the report takes from the WAF evidence of the scan. */
const botProtectionOf = (report: ReportV4): ScanReportView["bot_protection"] =>
  Option.match(
    Arr.findFirst(report.access_blockers, (blocker) => blocker.kind === "bot_protection"),
    {
      onNone: () => null,
      onSome: (blocker) => ({
        provider:
          blocker.provider === "" || blocker.provider === "Unknown"
            ? null
            : boundedText(blocker.provider, limits.name),
      }),
    },
  );

type ReportIssue = ReportV4["issues"][number];

/**
 * The order of the action plan: the largest change of the headline score
 * first, then the largest gain of checkpoint points, then the stable id. The
 * page shows the score change, so the order follows the number on the screen.
 * A stored report keeps the order of its build, which sorts on the checkpoint
 * points only.
 */
const byShownGain: Order.Order<ReportIssue> = Order.combineAll([
  Order.mapInput(Order.flip(Order.Number), (issue: ReportIssue) =>
    Math.max(0, issue.score_impact?.score_delta ?? 0),
  ),
  Order.mapInput(Order.flip(Order.Number), (issue: ReportIssue) => issue.potential_gain),
  Order.mapInput(Order.String, (issue: ReportIssue) => issue.checkpoint_id),
]);

/** The issue with bounds on each text. */
export const issueView = (issue: ReportIssue): typeof PageIssueView.Type => ({
  ...Struct.pick(issue, issueFields),
  name: boundedText(issue.name, limits.name),
  recommendation: boundedOptional(issue.recommendation, limits.recommendation),
  evidence: boundedOptional(issue.evidence, limits.details),
});

/** Keep the frozen score and locale. Order the issues by the gain on the screen. Bound text from the scanned site. */
export const scanReportView = (report: ReportV4): ScanReportView => ({
  ...Struct.pick(report, headlineFields),
  // The contract bounds the blocker, the remedy and the robots.txt groups.
  access_gate: {
    ...report.access_gate,
    checkpoint:
      report.access_gate.checkpoint === null
        ? null
        : siteCheckpointView(report.access_gate.checkpoint, report.domain),
  },
  categories: Arr.map(report.categories, (category) => ({
    ...category,
    ...categoryComposition(report, category),
    checkpoints: Arr.map(category.checkpoints, (cp) => siteCheckpointView(cp, report.domain)),
  })),
  journey: journeyOf(report),
  profile_checkpoints: profileCheckpoints,
  bot_protection: botProtectionOf(report),
  panels: Arr.map(report.panels, (panel) => ({
    ...panel,
    checkpoints: Arr.map(panel.checkpoints, (cp) => siteCheckpointView(cp, report.domain)),
  })),
  issues: Arr.map(Arr.sort(report.issues, byShownGain), (issue) => ({
    ...issueView(issue),
    potential_gain: issue.potential_gain,
  })),
});
