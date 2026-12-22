/**
 * The summary of a scan, as `mix isagentready.scan_url` prints it: the
 * overall score and grade, each applicable profile, each category, and each
 * checkpoint that failed or is partial. The summary of a page scan has the
 * page score, the categories of the page and the same checkpoint lines.
 */
import {
  isElixirProfiles,
  type PageScanResult,
  type ScanResult,
} from "@isagentready/scanner/scanner";
import * as Arr from "effect/Array";
import * as Rec from "effect/Record";
import * as Str from "effect/String";

const text = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : typeof value === "string" || typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

/** `format_percentage/1`: the rounded percentage, or `n/a`. */
const percentage = (value: unknown): string =>
  typeof value === "number" ? `${Math.round(value)}%` : "n/a";

const profileLines = (profiles: ScanResult["profiles"]): ReadonlyArray<string> =>
  isElixirProfiles(profiles)
    ? Arr.flatMap(Rec.toEntries(profiles), ([name, profile]) =>
        profile.applicable ? [`Profile ${name}: ${text(profile.score)}`] : [],
      )
    : Arr.flatMap(Rec.toEntries(profiles), ([name, profile]) =>
        profile.state === "scored" ? [`Profile ${name}: ${text(profile.score)}`] : [],
      );

/** The checkpoints of one evidence category, of a site scan or a page scan. */
type CategoryEvidence = Pick<
  (ScanResult["categories"] | PageScanResult["categories"])[number],
  "checkpoints"
>;

/** A line for each checkpoint that failed or is partial. */
const checkpointLines = (categories: ReadonlyArray<CategoryEvidence>): ReadonlyArray<string> =>
  Arr.flatMap(categories, (category) =>
    Arr.flatMap(category.checkpoints, (checkpoint) =>
      checkpoint.status === "fail" || checkpoint.status === "partial"
        ? [
            `${text(checkpoint.id)} ${text(checkpoint["name"])} ${text(checkpoint.status)} ${checkpoint.score}/${checkpoint.max_score}`,
          ]
        : [],
    ),
  );

/**
 * A URL for a message: without the query and the fragment. They can hold a
 * token, and a CI job keeps its output.
 */
export const withoutQuery = (url: string): string => Str.replace(url, /[?#].*$/s, "");

/** The summary lines of a page scan. A page score has no letter grade. */
export const pageSummaryLines = ({
  categories,
  final_url,
  score,
  url,
}: PageScanResult): ReadonlyArray<string> => [
  score.outcome.status === "scored"
    ? `Page score: ${text(score.page_score)}`
    : `Page score: ${score.outcome.status} (${text(score.outcome.reason)})`,
  ...(final_url === url ? [] : [`Redirected to ${withoutQuery(final_url)}`]),
  ...Arr.map(score.categories, (category) =>
    category.state === "scored"
      ? `Category ${category.id}: ${percentage(category.percentage)}`
      : `Category ${category.id}: ${category.state}`,
  ),
  ...checkpointLines(categories),
];

/** The summary lines of `result`. */
export const summaryLines = (result: ScanResult): ReadonlyArray<string> => [
  result.headline !== undefined && result.headline.outcome.status !== "scored"
    ? `Overall: ${result.headline.outcome.status} (${text(result.headline.outcome.reason)})`
    : `Overall: ${text(result.overall_score)} (${text(result.letter_grade)})`,
  ...profileLines(result.profiles),
  ...(result.headline === undefined
    ? Arr.map(
        result.categories,
        (category) =>
          `Category ${text(category.category)}: ${percentage(category.percentage)} (${text(category.letter_grade)})`,
      )
    : Arr.map(result.headline.categories, (category) =>
        category.state === "scored"
          ? `Category ${category.id}: ${percentage(category.percentage)} (${text(category.grade)})`
          : `Category ${category.id}: ${category.state}`,
      )),
  ...checkpointLines(result.categories),
];
