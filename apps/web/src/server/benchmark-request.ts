/**
 * Pure request parsing and API path builders for the benchmark research pages.
 * Keeps Effect out of the browser bundle by using only `import type`.
 */
import type { Locale } from "@isagentready/i18n";
import type { BenchmarkReportView } from "@isagentready/rankings-page/benchmark-model";

const MAX_VERSION_LENGTH = 128;

type BenchmarkRequest = {
  readonly locale: Locale;
  /** `null` on the index route; bounded string on the `:version` route. */
  readonly version: string | null;
};

export type BenchmarkLoad =
  | { readonly kind: "empty" }
  | { readonly kind: "report"; readonly report: BenchmarkReportView }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable" };

const field = (input: unknown, key: string): unknown =>
  typeof input === "object" && input !== null ? Reflect.get(input, key) : undefined;

const boundedVersion = (value: unknown): string | null =>
  typeof value === "string" ? value.slice(0, MAX_VERSION_LENGTH + 1) : null;

/** Validates and bounds the server function input of `loadBenchmark`. */
export const benchmarkRequest = (input: unknown): BenchmarkRequest => {
  const locale = field(input, "locale") === "nl" ? "nl" : "en";
  const version = boundedVersion(field(input, "version"));
  return { locale, version };
};

/** The internal API path of one benchmark page load. */
export const benchmarkApiPath = (request: BenchmarkRequest): string => {
  const base = `/pages/${request.locale}/benchmarks/state-of-agent-ready-web`;
  return request.version === null ? base : `${base}/${encodeURIComponent(request.version)}`;
};
