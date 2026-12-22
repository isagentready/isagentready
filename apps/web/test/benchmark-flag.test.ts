/** The flag of the published benchmark: which request waits for the API Worker. */
import { describe, expect, it } from "vite-plus/test";
import { makeBenchmarkFlag } from "../src/server/benchmark-flag.ts";

const published = () => Response.json({ state: "ready", version: "2026-12" });
const empty = () => Response.json({ state: "empty" });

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
    expect(await flag.at(29_999)).toBe(true);
    expect(flag.urls()).toEqual([
      "https://api.internal/pages/en/benchmarks/state-of-agent-ready-web",
    ]);
  });

  it("gives the last answer at once while an old answer gets its refresh", async () => {
    // The API Worker never answers the refresh. A request that waited for it would not end.
    const flag = flagWith(published, () => new Promise<Response>(() => undefined));
    await flag.at(0);
    expect(await flag.at(30_000)).toBe(true);
    // The refresh runs, so another request starts no other one in the next 30 seconds.
    expect(await flag.at(59_999)).toBe(true);
    expect(flag.calls()).toBe(2);
    expect(await flag.at(60_000)).toBe(true);
    expect(flag.calls()).toBe(3);
  });

  it("gives the new answer after the refresh", async () => {
    const flag = flagWith(empty, published);
    expect(await flag.at(0)).toBe(false);
    expect(await flag.at(30_000)).toBe(false);
    await flag.settle();
    expect(await flag.at(30_001)).toBe(true);
  });

  it("keeps the last answer when a refresh fails, and tries again after 30 seconds", async () => {
    const flag = flagWith(
      published,
      () => new Response(null, { status: 503 }),
      () => Promise.reject(new Error("no connection")),
      () => new Response("{"),
    );
    for (const [now, calls] of [
      [0, 1],
      [30_000, 2],
      [59_999, 2],
      [60_000, 3],
      [90_000, 4],
      [90_001, 4],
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
    await flag.at(30_000);
    await flag.at(60_000);
    answerSlowly(empty());
    await flag.settle();
    expect(await flag.at(60_001)).toBe(true);
  });

  it("asks again on the next request when no answer is known", async () => {
    const flag = flagWith(() => new Response(null, { status: 503 }), published);
    expect(await flag.at(0)).toBe(false);
    expect(await flag.at(1)).toBe(true);
  });
});
