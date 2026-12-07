/** The text of a `<time>` element in the time zone of the visitor, with the UTC fallback. */

type LocalTimeInput = {
  readonly datetime: string;
  readonly locale: string | undefined;
  readonly prefix: string;
  readonly utcFallback: string;
  readonly timeZone: string;
};

const knownTimeZone = (timeZone: string): boolean =>
  timeZone === "UTC" || Intl.supportedValuesOf("timeZone").includes(timeZone);

export const localTimeText = ({
  datetime,
  locale,
  prefix,
  utcFallback,
  timeZone,
}: LocalTimeInput): string => {
  const date = new Date(datetime);
  if (Number.isNaN(date.getTime()) || !knownTimeZone(timeZone)) {
    return `${prefix} ${utcFallback}`;
  }
  const formatted = new Intl.DateTimeFormat(locale === "nl" ? "nl-NL" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(date);
  return `${prefix} ${formatted} (${timeZone}), UTC: ${utcFallback.replace(/ UTC$/, "")}`;
};
