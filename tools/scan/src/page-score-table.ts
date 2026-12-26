/** The tables of `pnpm page-score:measure`. They hold totals and statistics, and no site name. */
import { currentGradeBands } from "@isagentready/scanner/current-version";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

/** The measured values of one recording. */
export interface PageScoreRow {
  readonly site: string;
  readonly site_outcome: string;
  readonly site_score: number | null;
  /** The calls of the site scan that the recording does not hold. */
  readonly site_gaps: number;
  readonly page_outcome: string;
  readonly page_score: number | null;
  readonly page_gaps: number;
  /** The score of the alternative rule: without the category Access and discovery. */
  readonly score_without_access: number | null;
  readonly categories: ReadonlyArray<{
    readonly id: string;
    readonly percentage: number | null;
    readonly state: string;
  }>;
}

type Pair = readonly [number, number];

const mean = (values: ReadonlyArray<number>): number =>
  Arr.reduce(values, 0, (sum, value) => sum + value) / values.length;

/** The rank of each value. Equal values share the mean of their ranks. */
const ranks = (values: ReadonlyArray<number>): ReadonlyArray<number> => {
  const order = Arr.sort(values, Order.Number);
  const first = new Map<number, number>();
  const count = new Map<number, number>();
  for (const [index, value] of order.entries()) {
    first.set(value, first.get(value) ?? index + 1);
    count.set(value, (count.get(value) ?? 0) + 1);
  }
  return Arr.map(values, (value) => (first.get(value) ?? 0) + ((count.get(value) ?? 1) - 1) / 2);
};

/**
 * The rank correlation of Spearman: the correlation of Pearson on the ranks.
 * `null` for fewer than 3 pairs, or when one side has one value only.
 */
export const spearman = (pairs: ReadonlyArray<Pair>): number | null => {
  const left = ranks(Arr.map(pairs, ([value]) => value));
  const right = ranks(Arr.map(pairs, ([, value]) => value));
  if (pairs.length < 3) {
    return null;
  }
  const leftMean = mean(left);
  const rightMean = mean(right);
  let product = 0;
  let leftSquares = 0;
  let rightSquares = 0;
  for (const [index, value] of left.entries()) {
    const a = value - leftMean;
    const b = (right[index] ?? 0) - rightMean;
    product += a * b;
    leftSquares += a * a;
    rightSquares += b * b;
  }
  return leftSquares === 0 || rightSquares === 0
    ? null
    : product / Math.sqrt(leftSquares * rightSquares);
};

/** The value at a share of the sorted values (nearest rank), or `null` without values. */
export const quantile = (values: ReadonlyArray<number>, share: number): number | null => {
  const sorted = Arr.sort(values, Order.Number);
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)] ?? null;
};

const numbers = (values: ReadonlyArray<number | null>): ReadonlyArray<number> =>
  Arr.filter(values, (value): value is number => value !== null);

/** The ranges of the grade bands of the current version, highest first. */
const bands: ReadonlyArray<readonly [minimum: number, maximum: number]> = Arr.map(
  currentGradeBands,
  ([minimum], index) => [minimum, (currentGradeBands[index - 1]?.[0] ?? 101) - 1],
);

const quantiles: ReadonlyArray<readonly [label: string, share: number]> = [
  ["Lowest", 0],
  ["10th percentile", 0.1],
  ["25th percentile", 0.25],
  ["Median", 0.5],
  ["75th percentile", 0.75],
  ["90th percentile", 0.9],
  ["Highest", 1],
];

const share = (count: number, total: number): string =>
  total === 0 ? "0" : `${count} (${Math.round((count * 100) / total)}%)`;

const shown = (value: number | null): string => (value === null ? "n/a" : String(value));

const correlation = (pairs: ReadonlyArray<Pair>): string => {
  const value = spearman(pairs);
  return value === null ? "n/a" : `${value.toFixed(2)} (n = ${pairs.length})`;
};

const tableOf = (
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<string> => {
  const line = (cells: ReadonlyArray<string>): string => `| ${Arr.join(cells, " | ")} |`;
  return [line(header), line(Arr.map(header, () => "---")), ...Arr.map(rows, line)];
};

/** A score rule: its values for the rows. */
type Rule = (row: PageScoreRow) => number | null;

const siteRule: Rule = (row) => row.site_score;
const pageRule: Rule = (row) => row.page_score;
const alternativeRule: Rule = (row) => row.score_without_access;
const rules: ReadonlyArray<Rule> = [siteRule, pageRule, alternativeRule];

const outcomeCount = (outcomes: ReadonlyArray<string>, outcome: string): string =>
  String(Arr.filter(outcomes, (value) => value === outcome).length);

/** The rows with a site score and a page score, as pairs for the correlation with `rule`. */
const pairsWith = (rows: ReadonlyArray<PageScoreRow>, rule: Rule): ReadonlyArray<Pair> =>
  Arr.flatMap(rows, (row): ReadonlyArray<Pair> => {
    const value = rule(row);
    return row.site_score === null || value === null ? [] : [[row.site_score, value]];
  });

const distribution = (rows: ReadonlyArray<PageScoreRow>): ReadonlyArray<string> => {
  const columns = Arr.map(rules, (rule) => numbers(Arr.map(rows, rule)));
  const line = (label: string, cell: (values: ReadonlyArray<number>) => string) => [
    label,
    ...Arr.map(columns, cell),
  ];
  return tableOf(
    ["Measure", "Site score", "Page score", "Page score without Access and discovery"],
    [
      line("Scored", (values) => String(values.length)),
      ...Arr.map(quantiles, ([label, at]) => line(label, (values) => shown(quantile(values, at)))),
      ...Arr.map(bands, ([minimum, maximum]) =>
        line(`${minimum} to ${maximum}`, (values) =>
          share(
            Arr.filter(values, (value) => value >= minimum && value <= maximum).length,
            values.length,
          ),
        ),
      ),
      [
        "Rank correlation with the site score",
        "",
        correlation(pairsWith(rows, pageRule)),
        correlation(pairsWith(rows, alternativeRule)),
      ],
    ],
  );
};

/** The categories of the pages with a page score. */
const categoryTable = (rows: ReadonlyArray<PageScoreRow>): ReadonlyArray<string> => {
  const pages = Arr.filter(rows, (row) => row.page_score !== null);
  const all = Arr.flatMap(pages, (row) => row.categories);
  return tableOf(
    ["Category of a scored page", "Scored", "100 percent", "Median"],
    Arr.map(Arr.dedupe(Arr.map(all, ({ id }) => id)), (id) => {
      const values = numbers(
        Arr.map(
          Arr.filter(all, (category) => category.id === id && category.state === "scored"),
          ({ percentage }) => percentage,
        ),
      );
      return [
        id,
        share(values.length, pages.length),
        share(Arr.filter(values, (value) => value === 100).length, values.length),
        shown(quantile(values, 0.5)),
      ];
    }),
  );
};

/** The lines of the report: the outcomes, the distribution and the categories. */
export const pageScoreTable = (rows: ReadonlyArray<PageScoreRow>): ReadonlyArray<string> => {
  const siteOutcomes = Arr.map(rows, (row) => row.site_outcome);
  const pageOutcomes = Arr.map(rows, (row) => row.page_outcome);
  return [
    `Recordings: ${rows.length}. With a gap in the replay: ${Arr.filter(rows, (row) => row.site_gaps > 0).length} site scans, ${Arr.filter(rows, (row) => row.page_gaps > 0).length} page scans.`,
    "Each recording is a home page, so the tables do not show the score of a page below the root.",
    "The replay compares the `Accept` header. A recorded Markdown answer is thus no answer for the second fetch of a home page that failed: that fetch is a gap, and the first answer stays. `parity:scan` does not compare the header, so it can score more sites.",
    "",
    ...tableOf(
      ["Outcome", "Site scans", "Page scans"],
      Arr.map(Arr.sort(Arr.dedupe([...siteOutcomes, ...pageOutcomes]), Order.String), (outcome) => [
        outcome,
        outcomeCount(siteOutcomes, outcome),
        outcomeCount(pageOutcomes, outcome),
      ]),
    ),
    "",
    ...distribution(rows),
    "",
    ...categoryTable(rows),
  ];
};
