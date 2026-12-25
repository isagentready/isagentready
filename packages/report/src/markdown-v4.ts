/**
 * The Markdown of a site report in contract 4.0 (methodology `2027-01`).
 * Each report value is data: the renderer uses the escapes of `markdown.ts`.
 */
import { requirementsHold } from "@isagentready/scanner/headline-scoring";
import { profileLabel } from "@isagentready/scanner/methodology";
import { version202701 } from "@isagentready/scanner/methodology-2027-01";
import * as Arr from "effect/Array";
import { checkpointFix, escape } from "./markdown.ts";
import type { ReportV4 } from "./next/report-v4.ts";
import { trimTrailing } from "./text.ts";

type Category = ReportV4["categories"][number];
type Checkpoint = Category["checkpoints"][number];
type Issue = ReportV4["issues"][number];
type Panel = ReportV4["panels"][number];
type Profile = ReportV4["profiles"]["ai_search_visibility"];
type RobotsPolicy = NonNullable<ReportV4["access_gate"]["robots_policy"]>;
type RobotsGroup = RobotsPolicy["groups"][number];

const profileOrder = [
  "ai_search_visibility",
  "browser_agent_usability",
  "api_tool_readiness",
] as const;

const lines = <A>(items: ReadonlyArray<A>, line: (item: A) => string): string =>
  Arr.join(Arr.map(items, line), "");

const outcomes: Readonly<Record<ReportV4["outcome"]["status"], string>> = {
  scored: "Measured",
  not_measurable: "Not measurable",
  incomplete: "Incomplete",
};

/** Stable ids of checkpoints whose surface requirements are not met by the site. */
const outsideStableIds = (detected: ReadonlyArray<string> | null): ReadonlySet<string> =>
  detected === null
    ? new Set()
    : new Set(
        Arr.flatMap(version202701.checkpoints, (rule) =>
          requirementsHold(rule, detected) ? [] : [rule.stableId],
        ),
      );

const summary = (report: ReportV4): string => {
  const { letter_grade, outcome, overall_score } = report;
  return (
    `## Summary\n\n- Domain: ${escape(report.domain)}` +
    `\n- Result: ${outcomes[outcome.status]}` +
    (outcome.reason === null ? "" : ` (${escape(outcome.reason)})`) +
    (overall_score === null || letter_grade === null
      ? ""
      : `\n- Score: ${overall_score}/100 (grade ${escape(letter_grade)})`) +
    "\n- Interpretation: This static score is not a prediction of agent task success." +
    "\n- AgentReady conformance is not verified. Find, then Read, then Act require evidence beyond these technical checks. Act applicability and expected answers remain unknown." +
    `\n- Methodology: ${escape(report.methodology_version)}` +
    `\n- Scanned at: ${escape(report.scanned_at)}` +
    `\n- Latest report: ${escape(report.report_url)}` +
    `\n- Immutable snapshot: ${escape(report.snapshot_url)}\n\n`
  );
};

const robotsGroupLine = (group: RobotsGroup): string => {
  const agent = escape(group.user_agent ?? "*");
  const agents = Arr.join(Arr.map(group.agents, escape), ", ");
  const rules = Arr.join(
    Arr.map(group.directives, ({ directive, path }) => `${escape(directive)} ${escape(path)}`),
    "; ",
  );
  const note = group.truncated ? " (more rules omitted)" : "";
  return `  - User-agent: ${agent} (${agents}): ${rules}${note}\n`;
};

const robotsPolicySection = (policy: RobotsPolicy | null): string => {
  if (policy === null || (policy.groups.length === 0 && !policy.truncated)) {
    return "";
  }
  const omitted = policy.truncated
    ? "  - Note: Some robots.txt groups could not be read and were omitted.\n"
    : "";
  return `- Robots policy:\n${lines(policy.groups, robotsGroupLine)}${omitted}`;
};

const gate = ({ access_gate }: ReportV4): string => {
  if (access_gate.passed !== false) {
    return "";
  }
  const { blocker, checkpoint, remedy, robots_policy } = access_gate;
  return (
    "## Access gate\n\n" +
    (blocker === null ? "" : `- Blocker: ${escape(blocker.message.text)}\n`) +
    (remedy === null ? "" : `- Remedy: ${escape(remedy.message.text)}\n`) +
    (checkpoint === null
      ? ""
      : `- Checkpoint: ${escape(checkpoint.checkpoint_id)}\n${checkpointFix(checkpoint)}`) +
    robotsPolicySection(robots_policy) +
    "\n"
  );
};

const profileValue = (profile: Profile): string => {
  if (profile.state === "scored" && profile.score !== null && profile.grade !== null) {
    return `${profile.score}/100 (grade ${escape(profile.grade)})`;
  }
  return profile.state === "not_applicable" ? "Not applicable" : "Unavailable";
};

const profiles = (report: ReportV4): string =>
  "## Purpose profiles\n\n" +
  lines(
    profileOrder,
    (name) => `- ${escape(profileLabel(name))}: ${profileValue(report.profiles[name])}\n`,
  ) +
  "\n";

const surfaces = ({ surfaces: { detected } }: ReportV4): string =>
  "## Applicable surfaces\n\n" +
  (detected !== null && detected.length > 0
    ? lines(detected, (surface) => `- ${escape(surface)}\n`)
    : "- Not classified\n") +
  "\n";

const accessBlockers = (report: ReportV4): string =>
  report.access_gate.passed === false || report.access_blockers.length === 0
    ? ""
    : "## Access blockers\n\n" +
      lines(
        report.access_blockers,
        (blocker) => `- ${escape(blocker.title)} (${escape(blocker.provider)})\n`,
      ) +
      "\n";

const issueSection =
  (categoryLabels: ReadonlyMap<string, string>) =>
  (issue: Issue): string =>
    `### ${escape(issue.checkpoint_id)}: ${escape(issue.name)}` +
    `\n\n- Priority: ${escape(issue.priority)}` +
    `\n- Category: ${escape(categoryLabels.get(issue.category) ?? issue.category)}` +
    `\n- Potential gain: ${issue.potential_gain} points` +
    `\n- Evidence: ${escape(issue.evidence)}` +
    (issue.recommendation === null || issue.recommendation === ""
      ? ""
      : `\n- Recommendation: ${escape(issue.recommendation)}`) +
    lines(
      issue.references,
      ({ title, url }) => `\n- Reference: ${escape(title)} (${escape(url)})`,
    ) +
    "\n";

const emptyIssuesText = (status: ReportV4["outcome"]["status"]): string =>
  status === "incomplete"
    ? "The scan is incomplete, so prioritized issues are unavailable.\n"
    : "No prioritized issues.\n";

const issues = (report: ReportV4, categoryLabels: ReadonlyMap<string, string>): string =>
  report.access_gate.passed === false
    ? ""
    : "## Prioritized issues\n\n" +
      (report.issues.length === 0
        ? emptyIssuesText(report.outcome.status)
        : lines(report.issues, issueSection(categoryLabels))) +
      "\n";

const hasFix = (checkpoint: Checkpoint): boolean =>
  checkpoint.fix.summary !== "" || checkpoint.fix.steps.length > 0;

const isFailing = (checkpoint: Checkpoint): boolean =>
  checkpoint.status === "fail" || checkpoint.status === "partial";

const checkpointStatus = (checkpoint: Checkpoint, applies: boolean): string =>
  applies || !isFailing(checkpoint) ? escape(checkpoint.status) : "not applicable";

const checkpointPoints = (checkpoint: Checkpoint, showPoints: boolean): string =>
  showPoints && checkpoint.applicable && checkpoint.score !== null && checkpoint.max_score !== null
    ? ` (${checkpoint.score}/${checkpoint.max_score})`
    : "";

const checkpointLine =
  (showPoints: boolean, outside: ReadonlySet<string>) =>
  (checkpoint: Checkpoint): string => {
    const applies = !outside.has(checkpoint.checkpoint_id);
    const fix = applies && hasFix(checkpoint) ? checkpointFix(checkpoint) : "";
    return (
      `- ${escape(checkpoint.checkpoint_id)} ${escape(checkpoint.name)}: ${checkpointStatus(checkpoint, applies)}${checkpointPoints(checkpoint, showPoints)}` +
      `; stage ${escape(checkpoint.stage)}; strength ${escape(checkpoint.strength ?? "none")}\n` +
      fix
    );
  };

const categoryScore = (category: Category): string => {
  if (
    category.state === "scored" &&
    category.score !== null &&
    category.max_score !== null &&
    category.percentage !== null &&
    category.grade !== null
  ) {
    return `${category.score}/${category.max_score} (${category.percentage}%, grade ${escape(category.grade)})`;
  }
  if (category.state === "not_applicable") {
    return "Not applicable";
  }
  return category.unavailable_reason === null
    ? "Unavailable"
    : `Unavailable (${escape(category.unavailable_reason)})`;
};

const categorySection =
  (outside: ReadonlySet<string>) =>
  (category: Category): string =>
    `### ${escape(category.label)}` +
    `\n\n- Weight: ${category.weight}%` +
    `\n- Score: ${categoryScore(category)}\n` +
    lines(category.checkpoints, checkpointLine(true, outside)) +
    "\n";

const categories = (report: ReportV4, outside: ReadonlySet<string>): string =>
  "## Headline categories\n\n" +
  (report.categories.length === 0
    ? "No category results.\n\n"
    : lines(report.categories, categorySection(outside)));

const panelSection =
  (outside: ReadonlySet<string>) =>
  (panel: Panel): string =>
    `### ${escape(panel.label)}` +
    `\n\n- Note: ${escape(panel.note)}` +
    (panel.adoption_percentage === null ? "" : `\n- Adoption: ${panel.adoption_percentage}%`) +
    "\n" +
    lines(panel.checkpoints, checkpointLine(false, outside)) +
    "\n";

const panels = (report: ReportV4, outside: ReadonlySet<string>): string =>
  report.panels.length === 0 ? "" : `## Panels\n\n${lines(report.panels, panelSection(outside))}`;

/** A contract 4.0 site report as bounded, escaped Markdown. */
export const renderMarkdownV4 = (report: ReportV4): string => {
  const categoryLabels: ReadonlyMap<string, string> = new Map(
    Arr.map(report.categories, (category) => [category.id, category.label] as const),
  );
  const outside = outsideStableIds(report.surfaces.detected);
  const text = Arr.join(
    [
      "# AI Agent Readiness Report\n\n",
      summary(report),
      gate(report),
      profiles(report),
      surfaces(report),
      accessBlockers(report),
      issues(report, categoryLabels),
      categories(report, outside),
      panels(report, outside),
    ],
    "",
  );
  return `${trimTrailing(text)}\n`;
};
