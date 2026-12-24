/** The text formats of the home page. The server and the browser give the same text. */
import type { Locale } from "@isagentready/i18n";
import { currentColourBands } from "@isagentready/scanner/current-version";
import { scoreBand, scoreBandsOf, type ScoreBand } from "@isagentready/ui/helpers";

type ElapsedUnit = "second" | "minute" | "hour" | "day";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The elapsed time in its largest whole unit. A clock difference gives zero seconds. */
export const elapsed = (
  milliseconds: number,
): { readonly unit: ElapsedUnit; readonly count: number } => {
  const time = Math.max(0, milliseconds);
  if (time < MINUTE) {
    return { unit: "second", count: Math.floor(time / 1_000) };
  }
  if (time < HOUR) {
    return { unit: "minute", count: Math.floor(time / MINUTE) };
  }
  return time < DAY
    ? { unit: "hour", count: Math.floor(time / HOUR) }
    : { unit: "day", count: Math.floor(time / DAY) };
};

const months: Readonly<Record<Locale, ReadonlyArray<string>>> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  nl: ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"],
};

/** The UTC day, for example `16 Dec 2026`. */
export const dayText = (time: number, locale: Locale): string => {
  const date = new Date(time);
  return `${date.getUTCDate()} ${months[locale][date.getUTCMonth()] ?? ""} ${date.getUTCFullYear()}`;
};

/** The UTC time, for example `09:42`. */
export const timeText = (time: number): string => new Date(time).toISOString().slice(11, 16);

const scoreTones: Readonly<Record<ScoreBand, string>> = {
  green: "text-score-high-text",
  orange: "text-score-mid-text",
  red: "text-score-low-text",
};

/** The color limits of the current methodology version. */
const currentScoreBands = scoreBandsOf(currentColourBands);

/** The text tone of a public score. The home page shows only scans of the current version. */
export const scoreTone = (score: number): string => scoreTones[scoreBand(score, currentScoreBands)];
