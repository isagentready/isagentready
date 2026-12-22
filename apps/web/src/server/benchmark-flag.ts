/**
 * Whether a benchmark is published. The navigation of each page of the main site shows its link
 * only then, so each page needs the answer before its first byte.
 */
import type { ApiFetcher } from "./internal-api.ts";

/** The age at which an answer gets a refresh. */
const REFRESH_AFTER_MS = 30_000;

const BENCHMARK_URL = "https://api.internal/pages/en/benchmarks/state-of-agent-ready-web";

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const isPublishedBenchmarkPayload = (body: unknown): boolean =>
  field(body, "state") !== "empty" && typeof field(body, "version") === "string";

/** The answer of the API Worker, or `null` when it gives none. */
const fetchPublishedBenchmark = async (internal: ApiFetcher): Promise<boolean | null> => {
  const response = await internal.fetch(new Request(BENCHMARK_URL)).catch(() => null);
  if (response === null) {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const body: unknown = await response.json().catch(() => undefined);
  return body === undefined ? null : isPublishedBenchmarkPayload(body);
};

/** What one request gives to the flag. */
interface FlagRequest {
  readonly internal: ApiFetcher;
  /** Keeps the request alive for work after the response. */
  readonly waitUntil: (work: Promise<unknown>) => void;
  readonly now: number;
}

/**
 * The flag with its memory. Only a request of an isolate without an answer waits for the API
 * Worker. A later request gets the last answer at once. When that answer is old, one request also
 * starts a refresh, which can end after its response. Requests do not share a promise: workerd
 * refuses the I/O of another request.
 */
export const makeBenchmarkFlag = (): ((request: FlagRequest) => Promise<boolean>) => {
  let known: { readonly published: boolean; readonly askedAt: number } | null = null;

  const load = async (internal: ApiFetcher, askedAt: number): Promise<boolean> => {
    const published = await fetchPublishedBenchmark(internal);
    // A slow answer does not replace the answer to a later question.
    if (published !== null && (known === null || askedAt >= known.askedAt)) {
      known = { published, askedAt };
    }
    return known?.published ?? false;
  };

  return async ({ internal, waitUntil, now }) => {
    if (known === null) {
      return load(internal, now);
    }
    const { published, askedAt } = known;
    if (now >= askedAt + REFRESH_AFTER_MS) {
      // The new time stops a second refresh. A refresh that fails keeps the last answer.
      known = { published, askedAt: now };
      waitUntil(load(internal, now));
    }
    return published;
  };
};
