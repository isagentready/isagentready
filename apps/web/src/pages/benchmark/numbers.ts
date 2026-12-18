import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";
import { formatDayFirst } from "@isagentready/ui/format-date";

export const countText = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale).format(value);

/** A stored text value. The API sends a whole number as digits and an unknown value as `-`. */
export const storedCount = (value: string): number => (/^\d+$/u.test(value) ? Number(value) : 0);

export const storedText = (value: string, locale: string): string =>
  /^\d+$/u.test(value) ? countText(Number(value), locale) : value;

/** A share as a percentage, or `null` when the total is not known. */
export const shareText = (
  part: number,
  total: number | null,
  locale: string,
  digits = 0,
): string | null =>
  total === null || total <= 0
    ? null
    : new Intl.NumberFormat(locale, {
        style: "percent",
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(part / total);

export const sum = (values: ReadonlyArray<number>): number =>
  values.reduce((total, value) => total + value, 0);

/** The sites with a score: each of them is in one score range. */
export const scoredSites = (report: BenchmarkReportView): number =>
  sum(report.scoreBins.map((bin) => bin.value));

export const dayText = (iso: string, locale: string): string =>
  formatDayFirst(iso.slice(0, 10), locale, "short");

/** The first day of a window without the year when the last day is in the same year. */
export const windowStartText = (start: string, end: string, locale: string): string => {
  const year = end.slice(0, 4);
  const text = dayText(start, locale);
  return start.startsWith(year) ? text.replace(` ${year}`, "") : text;
};
