/** The days of the compared scans, in UTC, so the server and the browser give the same text. */
import { m } from "@isagentready/i18n";
import type { SideResult } from "@isagentready/rankings-page/compare-model";
import { formatDayFirst } from "@isagentready/ui/format-date";

const isoDay = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** The day of the compared scan, for example `16 Dec 2026`. An older API Worker sends none. */
export const dayOf = (
  { completedAt }: Pick<SideResult, "completedAt">,
  locale: string,
): string | null =>
  completedAt === undefined || completedAt === null
    ? null
    : formatDayFirst(isoDay(completedAt), locale, "short");

/**
 * The sentence with the days of both scans. The first day has no month and year when the second
 * day has the same ones: `The scans ran on 16 and 15 Dec 2026.`
 */
export const scanDaysText = (
  a: Pick<SideResult, "completedAt">,
  b: Pick<SideResult, "completedAt">,
  locale: string,
): string | null => {
  const first = dayOf(a, locale);
  const second = dayOf(b, locale);
  if (first === null || second === null) return null;
  if (first === second) return m.web_the_scans_ran_on_date_bd83f021({ date: first });
  const [day = "", ...monthAndYear] = first.split(" ");
  return m.web_the_scans_ran_on_first_and_ab81ac39({
    first: second.endsWith(` ${monthAndYear.join(" ")}`) ? day : first,
    second,
  });
};
