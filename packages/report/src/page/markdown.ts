/**
 * The Markdown of a page report `page-1`. Each report value is data: the
 * renderer uses the escapes of the site report (`../markdown.ts`).
 *
 * The points of a checkpoint are only in the text when the report shows its
 * page score.
 */
import * as Arr from "effect/Array";
import { checkpointFix, escape } from "../markdown.ts";
import { trimTrailing } from "../text.ts";
import type { PageReport } from "./page-report.ts";

type Checkpoint = PageReport["categories"][number]["checkpoints"][number];

const lines = <A>(items: ReadonlyArray<A>, line: (item: A) => string): string =>
  Arr.join(Arr.map(items, line), "");

const outcomes: Readonly<Record<PageReport["outcome"]["status"], string>> = {
  scored: "Measured",
  not_measurable: "Not measurable",
  incomplete: "Incomplete",
};

const summary = (report: PageReport): string => {
  const { outcome, page_score, target } = report;
  return (
    `## Page\n\n- URL: ${escape(target.url)}` +
    (target.final_url === target.url ? "" : `\n- Redirected to: ${escape(target.final_url)}`) +
    `\n- Result: ${outcomes[outcome.status]}` +
    (outcome.reason === null ? "" : ` (${escape(outcome.reason)})`) +
    (page_score === null ? "" : `\n- Page score: ${page_score}/100`) +
    `\n- Methodology: ${escape(report.methodology_version)}` +
    `\n- Scanned at: ${escape(report.scanned_at)}` +
    `\n- Report: ${escape(report.report_url)}\n\n`
  );
};

const gate = ({ access_gate }: PageReport): string =>
  access_gate === null
    ? ""
    : `## Access gate\n\n- Blocker: ${escape(access_gate.blocker.message.text)}` +
      `\n- Remedy: ${escape(access_gate.remedy.message.text)}\n` +
      `- Checkpoint: ${escape(access_gate.checkpoint.checkpoint_id)}\n` +
      `${checkpointFix(access_gate.checkpoint)}\n`;

const issues = (report: PageReport): string =>
  report.access_gate !== null
    ? ""
    : "## Prioritized issues\n\n" +
      (report.issues.length === 0
        ? "No prioritized issues.\n"
        : lines(
            report.issues,
            (issue) =>
              `### ${escape(issue.checkpoint_id)}: ${escape(issue.name)}` +
              `\n\n- Priority: ${escape(issue.priority)}` +
              `\n- Evidence: ${escape(issue.evidence)}` +
              (issue.recommendation === null
                ? ""
                : `\n- Recommendation: ${escape(issue.recommendation)}`) +
              lines(
                issue.references,
                ({ title, url }) => `\n- Reference: ${escape(title)} (${escape(url)})`,
              ) +
              "\n",
          )) +
      "\n";

const checkpointLine =
  (hasScore: boolean) =>
  (checkpoint: Checkpoint): string => {
    const { checkpoint_id, max_score, name, score, status } = checkpoint;
    const points =
      hasScore && score !== null && max_score !== null ? ` (${score}/${max_score})` : "";
    return `- ${escape(checkpoint_id)} ${escape(name)}: ${escape(status)}${points}\n${checkpointFix(checkpoint)}`;
  };

const group = (label: string, checkpoints: ReadonlyArray<Checkpoint>, hasScore: boolean): string =>
  `### ${escape(label)}\n\n${
    checkpoints.length === 0
      ? "No checkpoint results.\n"
      : lines(checkpoints, checkpointLine(hasScore))
  }\n`;

const site = ({ site: result }: PageReport): string =>
  result === null
    ? ""
    : `## Site\n\n- Site: ${escape(result.url)}` +
      (result.overall_score === null || result.letter_grade === null
        ? ""
        : `\n- Site score: ${result.overall_score}/100 (grade ${escape(result.letter_grade)})`) +
      `\n- Scanned at: ${escape(result.scanned_at)}\n- Report: ${escape(result.report_url)}` +
      "\n- Note: The site result is not a part of the page result.\n\n";

/** A page report as bounded, escaped Markdown. */
export const renderPageMarkdown = (report: PageReport): string => {
  const hasScore = report.page_score !== null;
  const text = Arr.join(
    [
      "# AI Agent Readiness Page Report\n\n",
      summary(report),
      gate(report),
      issues(report),
      "## Checkpoint results\n\n",
      lines(report.categories, (category) => group(category.label, category.checkpoints, hasScore)),
      lines(report.panels, (panel) =>
        group(`${panel.label} (not a part of the result)`, panel.checkpoints, hasScore),
      ),
      site(report),
    ],
    "",
  );
  return `${trimTrailing(text)}\n`;
};
