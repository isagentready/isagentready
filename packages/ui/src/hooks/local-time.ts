/** LocalTime: rewrites a server-rendered `<time>` in the time zone of the visitor. */
import { localTimeText } from "./local-time-controller.ts";
import type { DomHook } from "./use-dom-hook.ts";

export const localTime: DomHook<HTMLTimeElement> = (element) => {
  element.textContent = localTimeText({
    datetime: element.dateTime,
    locale: element.dataset["locale"],
    prefix: element.dataset["prefix"] ?? "",
    utcFallback: element.dataset["utcFallback"] ?? "",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  });
  return () => undefined;
};
