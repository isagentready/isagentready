/** Date and time formats of the monitoring components. A port of `IsagentreadyWeb.MonitoringFormatter`. */
import type { MonitoringLocale } from "./copy.ts";

const pad = (value: number): string => String(value).padStart(2, "0");

const parts = (
  date: Date,
): {
  readonly year: number;
  readonly month: string;
  readonly day: string;
  readonly time: string;
} => ({
  year: date.getUTCFullYear(),
  month: pad(date.getUTCMonth() + 1),
  day: pad(date.getUTCDate()),
  time: `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`,
});

/** A time in UTC: "2026-09-01 at 09:00 UTC" or "01-09-2026 om 09:00 UTC". */
export const utcDatetime = (date: Date, locale: MonitoringLocale): string => {
  const { year, month, day, time } = parts(date);
  return locale === "nl"
    ? `${day}-${month}-${year} om ${time} UTC`
    : `${year}-${month}-${day} at ${time} UTC`;
};

/** An expiry time in UTC: "2026-09-01 09:00 UTC" or "01-09-2026 09:00 UTC". */
export const expiry = (date: Date, locale: MonitoringLocale): string => {
  const { year, month, day, time } = parts(date);
  return locale === "nl"
    ? `${day}-${month}-${year} ${time} UTC`
    : `${year}-${month}-${day} ${time} UTC`;
};

/** An ISO 8601 time in the format of Elixir: "2026-09-01T09:00:00Z". */
export const iso8601 = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/, "Z");

const shortLocales: Readonly<Record<MonitoringLocale, string>> = { en: "en-GB", nl: "nl-NL" };

/** The short forms of a time: "Tue 15 Dec", "09:02 CET", both, or the clock with its UTC time. */
export type ShortTimeFormat = "full" | "day" | "clock" | "clockUtc";

export type ShortTimeInput = {
  readonly date: Date;
  readonly locale: MonitoringLocale;
  readonly timeZone: string;
  /** The current year, or `null` when the caller does not know it. Another year shows in the text. */
  readonly year: number | null;
};

const shortParts = ({
  date,
  locale,
  timeZone,
  year,
}: ShortTimeInput): { readonly day: string; readonly time: string; readonly zone: string } => {
  const values = new Map(
    new Intl.DateTimeFormat(shortLocales[locale], {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value] as const),
  );
  const part = (type: Intl.DateTimeFormatPartTypes): string => values.get(type) ?? "";
  const day = `${part("weekday")} ${part("day")} ${part("month")}`;
  return {
    day: part("year") === String(year) ? day : `${day} ${part("year")}`,
    time: `${part("hour")}:${part("minute")}`,
    zone: part("timeZoneName"),
  };
};

/** A short time for a dense list: "Tue 15 Dec, 09:02 CET" or "di 15 dec, 09:02 CET". */
export const shortTime = (input: ShortTimeInput, format: ShortTimeFormat = "full"): string => {
  const { day, time, zone } = shortParts(input);
  const clock = `${time} ${zone}`;
  switch (format) {
    case "full":
      return `${day}, ${clock}`;
    case "day":
      return day;
    case "clock":
      return clock;
    case "clockUtc":
      return zone === "UTC" ? clock : `${clock} (${input.date.toISOString().slice(11, 16)} UTC)`;
  }
};
