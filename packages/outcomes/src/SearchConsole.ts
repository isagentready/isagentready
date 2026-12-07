/**
 * Port of `Isagentready.Outcomes.SearchConsoleImporter.parse_paths/3` and
 * `SearchConsoleEnvelope`: the bounded parse of the two daily Search Console
 * exports of an owner (`Dates.csv` and `Filters.csv`).
 *
 * The checks run in the Elixir order: the property, the size of each file,
 * the date rows, the span of the dates, then the filter rows. The parse
 * keeps only daily aggregates and the allowed filters; a query filter stops
 * the import.
 */
import { formatIsoDate, type IsoDate, parseIsoDate } from "@isagentready/scanner/iso8601";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import type * as Stream from "effect/Stream";
import { type InputLimits, readCsvStream, sizeRefusal } from "./CsvInput.ts";
import { compareWith, type FiniteDecimal, parseDecimal } from "./Decimal.ts";
import { ImportRefused } from "./Errors.ts";

/** `CsvLimits.search_console_max_bytes/0`: the largest accepted export file. */
export const searchConsoleMaxBytes = 2 * 1024 * 1024;

const limits: Omit<InputLimits, "declaredBytes"> = {
  maxBytes: searchConsoleMaxBytes,
  maxLineBytes: 16 * 1024,
  trimBom: true,
};
const maxRows = 2_000;
const maxDays = 550;

const datesHeader = ["Date", "Clicks", "Impressions", "CTR", "Position"] as const;
const filtersHeader = ["Filter", "Value"] as const;

/** `@allowed_filters`: the filter names that the scope keeps, and their keys. */
const allowedFilters: ReadonlyMap<string, string> = new Map([
  ["Search type", "search_type"],
  ["Country", "country"],
  ["Device", "device"],
  ["Search appearance", "search_appearance"],
]);

/** One uploaded file: its declared size and its bytes. */
export interface Upload<E = never, R = never> {
  readonly size: number;
  readonly chunks: Stream.Stream<Uint8Array, E, R>;
}

/** One day of Search Console totals. */
interface SearchConsoleMetric {
  readonly date: IsoDate;
  readonly clicks: number;
  readonly impressions: number;
  readonly ctr: FiniteDecimal;
  readonly position: FiniteDecimal;
}

export interface SearchConsoleImport {
  readonly metrics: ReadonlyArray<SearchConsoleMetric>;
  readonly scope: Readonly<Record<string, string>>;
  readonly sourceTimezone: "America/Los_Angeles";
  readonly provenance: "owner_uploaded_search_console_csv";
  readonly acceptedRows: number;
  readonly rejectedRows: 0;
  readonly dateFrom: string;
  readonly dateTo: string;
}

type Reason = ImportRefused["reason"];

/** `Integer.parse/1` that consumes the whole text and gives at least 0. Larger than 2^53 is refused. */
const count = (text: string): number | null => {
  if (!/^[+-]?[0-9]+$/u.test(text)) {
    return null;
  }
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 0 ? Math.abs(value) : null;
};

/** `decimal_percent/1`: `String.trim_trailing(value, "%")` removes every `%` at the end. */
const percent = (text: string): string => Str.replace(text, /%+$/u, "");

/** `parse_date_row/1`. A NaN or infinite value is `invalid_value`: D1 cannot store it. */
/** A finite decimal from `lowest` up to `highest` (both included), or `null`. */
const decimalIn = (text: string, lowest: number, highest: number | null): FiniteDecimal | null => {
  const value = parseDecimal(text);
  // A value beyond the double range cannot be stored in D1 (REAL), so it is refused.
  if (value?.kind !== "finite" || !Number.isFinite(value.value) || compareWith(value, lowest) < 0) {
    return null;
  }
  return highest !== null && compareWith(value, highest) > 0 ? null : value;
};

const dateRow = (row: ReadonlyArray<string>): SearchConsoleMetric | Reason => {
  if (row.length !== 5) {
    return "invalid_column_count";
  }
  const [dateText = "", clicksText = "", impressionsText = "", ctrText = "", positionText = ""] =
    row;
  const date = parseIsoDate(dateText);
  const clicks = count(clicksText);
  const impressions = count(impressionsText);
  const ctr = decimalIn(percent(ctrText), 0, 100);
  const position = decimalIn(positionText, 0, null);
  return date.ok && clicks !== null && impressions !== null && ctr !== null && position !== null
    ? { date: date.date, clicks, impressions, ctr, position }
    : "invalid_value";
};

/** Reads the rows of one file after its exact header. */
const readRows = <E, R>(
  upload: Upload<E, R>,
  header: ReadonlyArray<string>,
  onRow: (row: ReadonlyArray<string>) => Reason | null,
): Effect.Effect<Reason | null, E, R> =>
  Effect.gen(function* () {
    let seenHeader = false;
    let failure: Reason | null = null;
    const result = yield* readCsvStream(
      upload.chunks,
      { ...limits, declaredBytes: upload.size },
      (row) => {
        if (!seenHeader) {
          seenHeader = true;
          failure =
            row.length === header.length && Arr.every(row, (cell, index) => cell === header[index])
              ? null
              : "invalid_header";
        } else {
          failure = onRow(row);
        }
        return failure === null ? "continue" : "stop";
      },
    );
    return result.kind === "failed" ? result.reason : failure;
  });

const byDay = Order.mapInput(Order.Number, (metric: SearchConsoleMetric) => metric.date.days);

/** `parse_dates/1`. */
const parseDates = <E, R>(
  upload: Upload<E, R>,
): Effect.Effect<ReadonlyArray<SearchConsoleMetric> | Reason, E, R> =>
  Effect.gen(function* () {
    const metrics: Array<SearchConsoleMetric> = [];
    const dates = new Set<number>();
    const failure = yield* readRows(upload, datesHeader, (row) => {
      if (metrics.length === maxRows) {
        return "too_many_rows";
      }
      const metric = dateRow(row);
      if (typeof metric === "string") {
        return metric;
      }
      if (dates.has(metric.date.days)) {
        return "duplicate_date";
      }
      dates.add(metric.date.days);
      metrics.push(metric);
      return null;
    });
    if (failure !== null) {
      return failure;
    }
    const sorted = Arr.sort(metrics, byDay);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (first === undefined || last === undefined) {
      return "empty_file";
    }
    return last.date.days - first.date.days < maxDays ? sorted : "date_span_too_large";
  });

/** `parse_filters/1`. A later row of one filter replaces an earlier one. */
const parseFilters = <E, R>(
  upload: Upload<E, R>,
): Effect.Effect<Readonly<Record<string, string>> | Reason, E, R> =>
  Effect.gen(function* () {
    const scope: Record<string, string> = {};
    const failure = yield* readRows(upload, filtersHeader, (row) => {
      if (row.length !== 2) {
        return "invalid_filter_row";
      }
      const [name = "", value = ""] = row;
      if (name === "Query") {
        return "query_filter_not_allowed";
      }
      const key = allowedFilters.get(name);
      if (key !== undefined) {
        scope[key] = value;
      }
      return null;
    });
    if (failure !== null) {
      return failure;
    }
    return Rec.has(scope, "search_type") ? scope : "missing_search_type";
  });

/** `parse_paths/3`: both exports of one property that the owner verified. */
export const parseSearchConsole = <E, R>(input: {
  readonly property: string;
  readonly ownedHost: string;
  readonly dates: Upload<E, R>;
  readonly filters: Upload<E, R>;
}): Effect.Effect<SearchConsoleImport, ImportRefused | E, R> =>
  Effect.gen(function* () {
    if (input.property !== input.ownedHost) {
      return yield* new ImportRefused({ reason: "property_mismatch" });
    }
    const sizes = Arr.findFirst(
      [input.dates.size, input.filters.size],
      (size) => sizeRefusal(size, searchConsoleMaxBytes) !== null,
    );
    if (Option.isSome(sizes)) {
      return yield* new ImportRefused({
        reason: sizeRefusal(sizes.value, searchConsoleMaxBytes) ?? "invalid_file",
      });
    }
    const metrics = yield* parseDates(input.dates);
    if (typeof metrics === "string") {
      return yield* new ImportRefused({ reason: metrics });
    }
    const scope = yield* parseFilters(input.filters);
    if (typeof scope === "string") {
      return yield* new ImportRefused({ reason: scope });
    }
    const first = metrics[0];
    const last = metrics[metrics.length - 1];
    return {
      metrics,
      scope,
      sourceTimezone: "America/Los_Angeles",
      provenance: "owner_uploaded_search_console_csv",
      acceptedRows: metrics.length,
      rejectedRows: 0,
      dateFrom: first === undefined ? "" : formatIsoDate(first.date),
      dateTo: last === undefined ? "" : formatIsoDate(last.date),
    };
  });
