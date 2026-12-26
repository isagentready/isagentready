/** The flag of the published benchmark: which request waits for the API Worker. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { makeBenchmarkFlag } from "../src/server/benchmark-flag.ts";

const published = () => Response.json({ state: "ready", version: "2026-12" });
const empty = () => Response.json({ state: "empty" });
const never = () => new Promise<Response>(() => undefined);

/** The flag with an API Worker that answers from `answers`, and the work after the responses. */
const flagWith = (...answers: ReadonlyArray<() => Response | Promise<Response>>) => {
  const flag = makeBenchmarkFlag();
  const work: Array<Promise<unknown>> = [];
  const urls: Array<string> = [];
  const internal = {
    fetch: async (request: Request): Promise<Response> => {
      const answer = answers[urls.length] ?? empty;
      urls.push(request.url);
      return answer();
    },
  };
  return {
    at: (now: number) => flag({ internal, now, waitUntil: (promise) => work.push(promise) }),
    settle: () => Promise.all(work),
    calls: () => urls.length,
    urls: () => urls,
  };
};

describe("the flag of the published benchmark", () => {
  it("asks the API Worker once and keeps the answer", async () => {
    const flag = flagWith(published);
    expect(await flag.at(0)).toBe(true);
    expect(await flag.at(299_999)).toBe(true);
    expect(flag.urls()).toEqual([
      "https://api.internal/pages/en/benchmarks/state-of-agent-ready-web",
    ]);
  });

  it("gives the last answer at once while an old answer gets its refresh", async () => {
    // The API Worker never answers the refresh. A request that waited for it would not end.
    const flag = flagWith(published, never);
    await flag.at(0);
    expect(await flag.at(300_000)).toBe(true);
    // The refresh runs, so another request starts no other one in the next 5 minutes.
    expect(await flag.at(599_999)).toBe(true);
    expect(flag.calls()).toBe(2);
    expect(await flag.at(600_000)).toBe(true);
    expect(flag.calls()).toBe(3);
  });

  it("gives the new answer after the refresh", async () => {
    const flag = flagWith(empty, published);
    expect(await flag.at(0)).toBe(false);
    expect(await flag.at(300_000)).toBe(false);
    await flag.settle();
    expect(await flag.at(300_001)).toBe(true);
  });

  it("keeps the last answer when a refresh fails, and tries again after 5 minutes", async () => {
    const flag = flagWith(
      published,
      () => new Response(null, { status: 503 }),
      () => Promise.reject(new Error("no connection")),
      () => new Response("{"),
    );
    for (const [now, calls] of [
      [0, 1],
      [300_000, 2],
      [599_999, 2],
      [600_000, 3],
      [900_000, 4],
      [900_001, 4],
    ] as const) {
      expect(await flag.at(now)).toBe(true);
      await flag.settle();
      expect(flag.calls()).toBe(calls);
    }
  });

  it("ignores a slow answer that arrives after the answer to a later question", async () => {
    let answerSlowly: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => {
      answerSlowly = resolve;
    });
    const flag = flagWith(empty, () => slow, published);
    await flag.at(0);
    await flag.at(300_000);
    await flag.at(600_000);
    answerSlowly(empty());
    await flag.settle();
    expect(await flag.at(600_001)).toBe(true);
  });

  it("asks again on the next request when no answer is known", async () => {
    const flag = flagWith(() => new Response(null, { status: 503 }), published);
    expect(await flag.at(0)).toBe(false);
    expect(await flag.at(1)).toBe(true);
  });
});

describe("the flag while the API Worker is slow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The answer after `ms`, or `waits` when the page still waits. */
  const after = async (ms: number, answer: Promise<boolean>): Promise<boolean | "waits"> => {
    let result: boolean | "waits" = "waits";
    void answer.then((published) => {
      result = published;
    });
    await vi.advanceTimersByTimeAsync(ms);
    return result;
  };

  it("lets a page wait at most 150 ms for the first answer", async () => {
    const flag = flagWith(never);
    const first = flag.at(0);
    expect(await after(149, first)).toBe("waits");
    expect(await after(1, first)).toBe(false);
  });

  it("lets no page wait after a late answer, and asks again after 5 minutes", async () => {
    const flag = flagWith(never, never, published);
    await after(150, flag.at(0));
    expect(await after(0, flag.at(150))).toBe(false);
    expect(await after(0, flag.at(299_999))).toBe(false);
    expect(flag.calls()).toBe(1);
    // The API Worker still does not answer. One page asks, and the pages at that time do not wait.
    expect(await after(0, flag.at(300_000))).toBe(false);
    expect(await after(0, flag.at(300_001))).toBe(false);
    expect(flag.calls()).toBe(2);
    // The API Worker answers again.
    expect(await after(0, flag.at(600_000))).toBe(false);
    expect(await after(0, flag.at(600_001))).toBe(true);
    expect(flag.calls()).toBe(3);
  });

  it("uses a late answer from the moment that it arrives", async () => {
    const flag = flagWith(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(published()), 500)),
    );
    expect(await after(150, flag.at(0))).toBe(false);
    // The question outlives its response, so workerd must keep the request alive for it.
    const kept = flag.settle().then(() => true);
    expect(await after(349, kept)).toBe("waits");
    expect(await after(1, kept)).toBe(true);
    expect(await after(0, flag.at(500))).toBe(true);
    expect(flag.calls()).toBe(1);
  });

  it("keeps the answer of another request that arrives before the limit", async () => {
    const flag = flagWith(never, published);
    const slow = flag.at(0);
    expect(await after(75, flag.at(75))).toBe(true);
    expect(await after(75, slow)).toBe(true);
  });

  it("starts no timer for a page that has its answer", async () => {
    const flag = flagWith(published);
    expect(await flag.at(0)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
