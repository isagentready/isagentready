/** Dates in the format of `IsagentreadyWeb.LocaleHelpers.format_date/3`. */

const englishMonths = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const dutchMonths = [
  "januari",
  "februari",
  "maart",
  "april",
  "mei",
  "juni",
  "juli",
  "augustus",
  "september",
  "oktober",
  "november",
  "december",
];
const dutchShortMonths = [
  "jan",
  "feb",
  "mrt",
  "apr",
  "mei",
  "jun",
  "jul",
  "aug",
  "sep",
  "okt",
  "nov",
  "dec",
];

/** An ISO date (`YYYY-MM-DD`) as the year, the month (1 to 12) and the day. */
const parts = (isoDate: string): readonly [number, number, number] => {
  const [year = 0, month = 1, day = 1] = isoDate.split("-").map(Number);
  return [year, month, day];
};

/**
 * Formats an ISO date. English: "March 15, 2026" or "Mar 15, 2026". Dutch: "15 maart 2026" or
 * "15 mrt 2026".
 */
export const formatDate = (
  isoDate: string,
  locale: string,
  format: "long" | "short" = "long",
): string => {
  const [year, month, day] = parts(isoDate);
  if (locale === "nl") {
    return `${day} ${(format === "long" ? dutchMonths : dutchShortMonths)[month - 1] ?? ""} ${year}`;
  }
  const name = englishMonths[month - 1] ?? "";
  return `${format === "long" ? name : name.slice(0, 3)} ${String(day).padStart(2, "0")}, ${year}`;
};
