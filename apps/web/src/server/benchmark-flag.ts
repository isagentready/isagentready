/**
 * Whether a benchmark is published. The navigation of each page of the main site shows its link
 * only then, so each page needs the answer before its first byte.
 */
import type { ApiFetcher } from "./internal-api.ts";

/** The age at which an answer gets a refresh (5 minutes). */
const REFRESH_AFTER_MS = 300_000;

/** The longest time that a page waits for the first answer before serving and refreshing in the background. */
const FIRST_ANSWER_MS = 150;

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

/** The result of the work, or `late` when it takes longer than `ms`. */
const within = async <A>(work: Promise<A>, ms: number): Promise<A | "late"> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ms);
  });
  const first = await Promise.race([work, late]);
  clearTimeout(timer);
  return first;
};

/**
 * The flag with its memory. Only a request of an isolate without an answer waits for the API
 * Worker, and at most 1 second: a slow API Worker must not stop a page that does not need it.
 * After that second the flag counts as not published until an answer arrives. A later request
 * gets the last answer at once. When that answer is old, one request also starts a refresh, which
 * can end after its response. Requests do not share a promise: workerd refuses the I/O of another
 * request.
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

  const firstAnswer = async ({ internal, waitUntil, now }: FlagRequest): Promise<boolean> => {
    const loading = load(internal, now);
    const answer = await within(loading, FIRST_ANSWER_MS);
    if (answer !== "late") {
      return answer;
    }
    waitUntil(loading);
    // Another request can have the answer by now.
    known ??= { published: false, askedAt: now };
    return known.published;
  };

  return async (request) => {
    if (known === null) {
      return firstAnswer(request);
    }
    const { internal, waitUntil, now } = request;
    const { published, askedAt } = known;
    if (now >= askedAt + REFRESH_AFTER_MS) {
      // The new time stops a second refresh. A refresh that fails keeps the last answer.
      known = { published, askedAt: now };
      waitUntil(load(internal, now));
    }
    return published;
  };
};
