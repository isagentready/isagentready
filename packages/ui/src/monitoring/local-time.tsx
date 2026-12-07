import { useEffect, useRef, type ReactElement } from "react";
import { localTime } from "../hooks/local-time.ts";
import { mountOn } from "../hooks/use-dom-hook.ts";
import type { MonitoringLocale } from "./copy.ts";
import { iso8601, utcDatetime } from "./format.ts";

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
