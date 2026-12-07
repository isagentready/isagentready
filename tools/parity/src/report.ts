/**
 * The difference report of a comparison run: the counts for the console and
 * the full report for a file outside the repository.
 *
 * The console text holds counts only: per cause, per checkpoint and per
 * field. It holds no domain and no page content.
 */
import { isJsonObject, type JsonValue } from "@isagentready/scanner/json";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { type Classified, classify } from "./causes.ts";
import type { SiteOutcome } from "./run.ts";

export interface SiteReport {
  readonly site: string;
  readonly outcome: SiteOutcome["kind"];
  readonly detail: string;
  readonly replayNotes: ReadonlyArray<string>;
  readonly differences: ReadonlyArray<Classified>;
  readonly headline: {
    readonly elixir: { readonly score: JsonValue; readonly grade: JsonValue };
    readonly port: { readonly score: JsonValue; readonly grade: JsonValue };
  } | null;
}

/** Whether a difference belongs to `category` (`1` for discovery, and so on). */
type Filter = (difference: Classified) => boolean;

const categoryPrefixes: Readonly<Record<string, string>> = {
  discovery: "1",
  structured_data: "2",
  semantics: "3",
  agent_protocols: "4",
  security: "5",
};

/** The filter of `--category`: the checkpoints and the category fields of one category. */
export const categoryFilter = (category: string): Filter => {
  const prefix = categoryPrefixes[category] ?? category;
  return (difference) =>
    difference.scope === `categories.${category}` ||
    (difference.id !== null && Str.split(difference.id, ".")[0] === prefix);
};

const headlineOf = (result: JsonValue) => ({
  score: isJsonObject(result) ? (result["overall_score"] ?? null) : null,
  grade: isJsonObject(result) ? (result["letter_grade"] ?? null) : null,
});

/** The report of one site. */
export const siteReport = (site: string, outcome: SiteOutcome, filter: Filter): SiteReport => {
  switch (outcome.kind) {
    case "compared":
      return {
        site,
        outcome: outcome.kind,
        detail: `semantics: ${outcome.semantics}; misses ${outcome.misses}; stalled ${outcome.stalled}`,
        replayNotes: outcome.replayNotes,
        differences: Arr.filter(
          classify(outcome.differences, {
            misses: outcome.misses,
            stalled: outcome.stalled,
            elixir: outcome.elixir,
            port: outcome.port,
          }),
          filter,
        ),
        headline: { elixir: headlineOf(outcome.elixir), port: headlineOf(outcome.port) },
      };
    case "stalled":
    case "defect":
      return {
        site,
        outcome: outcome.kind,
        detail: outcome.reason,
        replayNotes: [],
        differences: [],
        headline: null,
      };
    case "same-error":
      return {
        site,
        outcome: outcome.kind,
        detail: outcome.reason,
        replayNotes: [],
        differences: [],
        headline: null,
      };
    case "error-differs":
      return {
        site,
        outcome: outcome.kind,
        detail: `elixir ${outcome.elixir}; port ${outcome.port}`,
        replayNotes: [],
        differences: [],
        headline: null,
      };
  }
};

const countBy = <A>(
  items: ReadonlyArray<A>,
  key: (item: A) => string,
): ReadonlyArray<readonly [string, number]> =>
  Arr.sort(
    Rec.toEntries(Rec.map(Arr.groupBy(items, key), (group) => group.length)),
    Order.mapInput(Order.Number, ([, count]: readonly [string, number]) => -count),
  );

interface Gap {
  readonly report: SiteReport | undefined;
  readonly gap: number;
}

const emptyGap: Gap = { report: undefined, gap: 0 };

const numberOf = (value: JsonValue): number | undefined =>
  typeof value === "number" ? value : undefined;

/** The overall score of the Elixir scan and of the port, when each has one. */
const scoresOf = (report: SiteReport): readonly [number | undefined, number | undefined] =>
  report.headline === null
    ? [undefined, undefined]
    : [numberOf(report.headline.elixir.score), numberOf(report.headline.port.score)];

/** The summary lines for the console: counts only. */
export const summaryLines = (reports: ReadonlyArray<SiteReport>): ReadonlyArray<string> => {
  const compared = Arr.filter(reports, (report) => report.outcome === "compared");
  const differences = Arr.flatMap(reports, (report) => report.differences);
  const sameScore = Arr.filter(
    compared,
    (report) =>
      report.headline !== null && report.headline.elixir.score === report.headline.port.score,
  );
  const sameGrade = Arr.filter(
    compared,
    (report) =>
      report.headline !== null && report.headline.elixir.grade === report.headline.port.grade,
  );
  const gaps = Arr.flatMap(compared, (report) => {
    const [elixir, port] = scoresOf(report);
    return elixir === undefined || port === undefined
      ? []
      : [{ report, gap: Math.abs(elixir - port) }];
  });
  // A scan without an overall score has a checker that failed or timed out.
  const oneScore = Arr.filter(compared, (report) => {
    const [elixir, port] = scoresOf(report);
    return (elixir === undefined) !== (port === undefined);
  });
  const largest = Arr.reduce(gaps, emptyGap, (best, item) => (item.gap > best.gap ? item : best));
  const largestReport = largest.report;
  const largestCauses =
    largestReport === undefined
      ? "none"
      : Arr.join(
          [
            ...new Set(
              Arr.flatMap(largestReport.differences, (item) =>
                item.cause === "follows" ? [] : [item.cause],
              ),
            ),
          ].sort(),
          ", ",
        );
  return [
    `recordings: ${reports.length}`,
    `compared: ${compared.length}`,
    `failed scans with the same error: ${Arr.filter(reports, (report) => report.outcome === "same-error").length}`,
    `scans stopped by a stalled call outside a checker: ${Arr.filter(reports, (report) => report.outcome === "stalled").length}`,
    `scans that died with a defect outside a checker: ${Arr.filter(reports, (report) => report.outcome === "defect").length}`,
    `scans with another outcome: ${Arr.filter(reports, (report) => report.outcome === "error-differs").length}`,
    `same headline score: ${sameScore.length} of ${compared.length}`,
    `same grade: ${sameGrade.length} of ${compared.length}`,
    `headline score in one scan only: ${oneScore.length}`,
    `largest score difference where both scans have a score: ${largest.gap} (causes: ${largestCauses})`,
    `differences: ${differences.length}`,
    "by cause:",
    ...Arr.map(
      countBy(differences, (item) => item.cause),
      ([key, count]) => `  ${key}: ${count}`,
    ),
    "by cause and checkpoint:",
    ...Arr.map(
      countBy(differences, (item) => `${item.cause} | ${item.id ?? item.scope} ${item.field}`),
      ([key, count]) => `  ${key}: ${count}`,
    ),
  ];
};
