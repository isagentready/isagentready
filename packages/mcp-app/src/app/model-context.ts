/**
 * The text about the screen for the assistant (`ui/update-model-context`).
 *
 * It has only fields of our own report: no detail, evidence or other text that
 * can come from the scanned site, because such a text can hold an instruction
 * for the assistant. The person can read the text too.
 */
import { siteUrl } from "../format.ts";
import type { ComparedSite, Comparison } from "./comparison.ts";
import type { Report } from "./report.ts";
import type { Screen } from "./state.ts";

const MAX_LENGTH = 1200;
const MAX_PART = 80;
const MAX_CHECKPOINTS = 5;

interface ContextBlock {
  readonly text: string;
  readonly title: string;
}

/** A value of the report as one short part of a line. */
const part = (value: string): string => value.replace(/\s+/gu, " ").trim().slice(0, MAX_PART);

const scoreLine = (score: Report["score"]): string =>
  score === null ? "No score" : `Grade ${part(score.grade)}, score ${score.value} of 100`;

const methodologyText = (methodology: string | null): string =>
  methodology === null ? "" : `, methodology ${part(methodology)}`;

const reportText = (report: Report, base: string): string => {
  const day = /^\d{4}-\d{2}-\d{2}/u.exec(report.scannedAt ?? "")?.[0];
  const categories = report.categories.map(
    ({ label, percentage }) => `${part(label)} ${percentage ?? "not scored"}`,
  );
  const checkpoints = report.issues
    .slice(0, MAX_CHECKPOINTS)
    .map(({ id, name }) => `${part(id)} ${part(name)}`);
  const url = siteUrl(base, report.path);
  return [
    `IsAgentReady report in view: ${report.domain}`,
    `${scoreLine(report.score)}, outcome ${report.outcome}${methodologyText(report.methodology)}${
      day === undefined ? "" : `, scanned ${day}`
    }.`,
    ...(url === null ? [] : [`Full report: ${url}`]),
    ...(categories.length === 0 ? [] : [`Categories: ${categories.join(", ")}.`]),
    ...(checkpoints.length === 0 ? [] : [`Top checkpoints to fix: ${checkpoints.join(", ")}.`]),
  ].join("\n");
};

const siteText = ({ domain, score, methodology }: ComparedSite): string =>
  `${domain}: ${scoreLine(score)}${methodologyText(methodology)}.`;

const comparisonText = (comparison: Comparison): string => {
  const { left, right } = comparison;
  const sites = [siteText(left), siteText(right)];
  const title = `IsAgentReady comparison in view: ${left.domain} and ${right.domain}`;
  if (!comparison.comparable) {
    return [title, "Comparable: no.", ...sites].join("\n");
  }
  const areas = comparison.areas.map((area) => `${part(area.id)} ${area.left} and ${area.right}`);
  return [
    title,
    `Comparable: yes. Score gap: ${comparison.gap}.`,
    ...sites,
    ...(areas.length === 0 ? [] : [`Areas, in the same order of sites: ${areas.join(", ")}.`]),
  ].join("\n");
};

const block = (title: string, text: string): ReadonlyArray<ContextBlock> => [
  { title, text: text.slice(0, MAX_LENGTH) },
];

/** The context for a screen. It is empty for a screen without a result, so no old result stays. */
export const contextOf = (screen: Screen, base: string): ReadonlyArray<ContextBlock> => {
  if (screen.kind === "report" && screen.result.kind === "report") {
    const { report } = screen.result;
    return block(report.domain, reportText(report, base));
  }
  if (screen.kind === "compare" && screen.phase.kind === "ready") {
    const { comparison } = screen.phase;
    const title = `${comparison.left.domain}, ${comparison.right.domain}`;
    return block(title, comparisonText(comparison));
  }
  return [];
};
