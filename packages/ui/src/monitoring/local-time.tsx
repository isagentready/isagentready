import { useEffect, useRef, type ReactElement } from "react";
import { localTime } from "../hooks/local-time.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import type { MonitoringLocale } from "./copy.ts";
import { iso8601, shortTime, type ShortTimeFormat, utcDatetime } from "./format.ts";

export type LocalTimeProps = {
  readonly id: string;
  readonly date: Date;
  readonly locale: MonitoringLocale;
  /** The text before the time, for example "Around". */
  readonly prefix: string;
  readonly className?: string | undefined;
};

/** A time in UTC that the browser rewrites in the time zone of the visitor. */
export const LocalTime = ({
  id,
  date,
  locale,
  prefix,
  className,
}: LocalTimeProps): ReactElement => {
  const ref = useRef<HTMLTimeElement>(null);
  const fallback = utcDatetime(date, locale);
  useEffect(() => mountOn(ref, localTime), [fallback, prefix]);
  return (
    <time
      ref={ref}
      id={id}
      dateTime={iso8601(date)}
      data-locale={locale}
      data-prefix={prefix}
      data-utc-fallback={fallback}
      className={className}
    >
      {prefix} {fallback}
    </time>
  );
};

export type ShortTimeProps = Omit<LocalTimeProps, "prefix"> & {
  /** The text before the time. A screen reader and the page show it. */
  readonly prefix?: string | undefined;
  readonly format?: ShortTimeFormat | undefined;
};

/** The short form of `LocalTime`. The complete UTC time is the title of the element. */
export const ShortTime = ({
  id,
  date,
  locale,
  prefix = "",
  format = "full",
  className,
}: ShortTimeProps): ReactElement => {
  const ref = useRef<HTMLTimeElement>(null);
  const millis = date.getTime();
  const lead = prefix === "" ? "" : `${prefix} `;
  useEffect(() => {
    if (ref.current !== null) {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const year = new Date().getFullYear();
      ref.current.textContent = `${lead}${shortTime({ date: new Date(millis), locale, timeZone, year }, format)}`;
    }
  }, [millis, locale, lead, format]);
  const fallback = utcDatetime(date, locale);
  return (
    <time
      ref={ref}
      id={id}
      dateTime={iso8601(date)}
      title={fallback}
      data-locale={locale}
      data-prefix={prefix}
      data-utc-fallback={fallback}
      className={className}
    >
      {`${lead}${shortTime({ date, locale, timeZone: "UTC", year: null }, format)}`}
    </time>
  );
};
