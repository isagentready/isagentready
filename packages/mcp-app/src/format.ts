/** The texts and the links that each view makes from the fields of a report. */
import type { Language } from "./config.ts";
import { stringOf } from "./values.ts";

/** Fills each `{name}` of a text. */
export const fill = (text: string, bindings: Readonly<Record<string, string>> = {}): string =>
  Object.entries(bindings).reduce(
    (result, [name, value]) => result.replace(`{${name}}`, () => value),
    text,
  );

/** The date of an ISO time, or `null` for another value. */
export const formatDate = (
  language: Language,
  value: unknown,
  timeStyle?: "short",
): string | null => {
  const date = new Date(stringOf(value) ?? Number.NaN);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  // A fixed locale: a malformed locale of the host would make Intl throw.
  const locale = language === "nl" ? "nl-NL" : "en-US";
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    ...(timeStyle === undefined ? {} : { timeStyle }),
  }).format(date);
};

/** The absolute URL of a page on the site at `base`, or `null` for another origin. */
export const siteUrl = (base: string, value: unknown): string | null => {
  const url = stringOf(value) ?? "";
  if (url.startsWith("/") && !url.startsWith("//")) {
    return `${base}${url}`;
  }
  return url.startsWith(`${base}/`) ? url : null;
};
