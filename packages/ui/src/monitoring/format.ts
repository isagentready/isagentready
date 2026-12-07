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
