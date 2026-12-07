/**
 * The request of the compare page and the origin rule of its POST: the pure
 * parts of `compare-page.ts`, without the bindings of the Worker.
 */
import { siteForHost } from "../shell/site.ts";
import type { CompareView } from "@isagentready/rankings-page/compare-model";

/** The longest raw domain that the page forwards. The scan API refuses a URL over 2 048 bytes. */
export const MAX_DOMAIN_INPUT = 2_048;

type CompareRequest = {
  readonly locale: "en" | "nl";
  readonly a: string;
  readonly b: string;
};

export type CompareLoad =
  | { readonly kind: "view"; readonly view: CompareView }
  | { readonly kind: "unavailable" };

const field = (input: unknown, key: string): string => {
  const value = typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;
  return typeof value === "string" ? value.slice(0, MAX_DOMAIN_INPUT) : "";
};

export const compareRequest = (input: unknown): CompareRequest => ({
  locale: field(input, "locale") === "nl" ? "nl" : "en",
  a: field(input, "a"),
  b: field(input, "b"),
});

export const compareApiPath = (request: CompareRequest): string =>
  `/pages/${request.locale}/compare?${new URLSearchParams({ a: request.a, b: request.b }).toString()}`;

/**
 * `POST` comes from a form of this site only. A browser sends `Sec-Fetch-Site` or `Origin` with
 * a POST; a cross-site form cannot start scans in the name of a visitor.
 */
export const isSameOrigin = (request: Request): boolean => {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) {
    return site === "same-origin";
  }
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
};

/** The answer of the scan API to one start. */
type StartResult = { readonly status: number; readonly retryAfter: number | null };

/** What the compare page tells the visitor after a start of the scans. */
export type StartNotice =
  | { readonly kind: "rate_limited"; readonly minutes: number }
  | { readonly kind: "failed" };

/** The longest wait that the notice names: one day. */
const MAX_NOTICE_MINUTES = 1_440;

const boundedMinutes = (minutes: number): number =>
  Math.min(Math.max(Math.trunc(minutes), 1), MAX_NOTICE_MINUTES);

/**
 * The notice of the starts. Port of `rate_limit_message/1` and of "Could not start scan" in
 * `CompareLive.start_missing_scans/5`. A 202 or 200 is a start; a 429 gives the wait in minutes
 * (at least 1); each other answer is a failure.
 */
export const startNotice = (results: ReadonlyArray<StartResult>): StartNotice | null => {
  const limited = results.find((result) => result.status === 429);
  if (limited !== undefined) {
    return { kind: "rate_limited", minutes: boundedMinutes((limited.retryAfter ?? 60) / 60) };
  }
  return results.some((result) => result.status !== 200 && result.status !== 202)
    ? { kind: "failed" }
    : null;
};

/** The query of the page after a start, so the GET page shows the notice. */
export const noticeQuery = (notice: StartNotice | null): string =>
  notice === null
    ? ""
    : notice.kind === "failed"
      ? "?start=failed"
      : `?start=rate_limited&minutes=${notice.minutes}`;

/** The notice of the query of the GET page. An unknown or unbounded value gives no notice. */
export const parseNotice = (
  start: string | undefined,
  minutes: string | undefined,
): StartNotice | null => {
  if (start === "failed") {
    return { kind: "failed" };
  }
  const count = Number(minutes);
  return start === "rate_limited" && Number.isInteger(count)
    ? { kind: "rate_limited", minutes: boundedMinutes(count) }
    : null;
};

/** webmcpaudit.com has no compare page, so its POST starts no scan. */
export const isWebMcpHost = (request: Request): boolean =>
  siteForHost(new URL(request.url).host).key === "webmcpaudit";
