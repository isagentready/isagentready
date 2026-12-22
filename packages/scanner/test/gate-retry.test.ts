/**
 * The homepage retry of the access gate (`botAccess: "gate"`, 2027-01): one
 * more fetch after a fetch that fails the gate. The second answer counts
 * only when it passes the gate.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type { Checker } from "../src/checker.ts";
import type { PageResult } from "../src/fetcher.ts";
import { TransportError } from "../src/fetch-errors.ts";
import { runScan, ScanFetchFailed } from "../src/scanner.ts";
import { makeStubFetcher, page } from "./support/stub-fetcher.ts";

const url = "https://example.com";
const challenge = page("<html><title>Just a moment...</title><body>cf-chl</body></html>", {
  status: 403,
  headers: { server: "cloudflare", "cf-mitigated": "challenge" },
});
const ok = page("<html><body><main><h1>Home</h1></main></body></html>");

/** A checker that records the page status it receives. */
const recording = (seen: Array<number>): Checker => ({
  category: "discovery",
  check: (input) =>
    Effect.sync(() => {
      seen.push(input.pageStatus);
      return { category: "discovery", score: 0, max_score: 0, checkpoints: [] };
    }),
});

const isTransportError = Schema.is(TransportError);

/** The page fetch answers in order; the last answer repeats. */
const sequence = (
  index: Ref.Ref<number>,
  answers: ReadonlyArray<PageResult | TransportError>,
): Effect.Effect<PageResult, TransportError> =>
  Effect.flatMap(
    Ref.getAndUpdate(index, (value) => value + 1),
    (position) => {
      const answer = answers[Math.min(position, answers.length - 1)];
      return answer === undefined || isTransportError(answer)
        ? Effect.fail(answer ?? new TransportError({ reason: "closed" }))
        : Effect.succeed(answer);
    },
  );

const statusUnder = (version: string, answers: ReadonlyArray<PageResult | TransportError>) =>
  Effect.gen(function* () {
    const seen: Array<number> = [];
    const index = yield* Ref.make(0);
    const stub = makeStubFetcher({ page: { [url]: sequence(index, answers) } });
    yield* runScan(url, {
      methodologyVersion: version,
      checkers: [recording(seen)],
      homepageRetryDelayMillis: 0,
    }).pipe(Effect.provide(stub.layer), Effect.orDie);
    return { status: seen[0], fetches: Arr.filter(stub.calls, (call) => call.url === url).length };
  });

describe("the homepage retry of the gate", () => {
  it.effect("uses the second answer when it passes the gate (old rule: no second fetch)", () =>
    Effect.gen(function* () {
      expect(yield* statusUnder("2027-01", [challenge, ok])).toMatchObject({ status: 200 });
      expect(yield* statusUnder("2026-10-30", [challenge, ok])).toMatchObject({ status: 403 });
    }),
  );

  it.effect("fetches again after a page before the site, and does not accept one as answer", () =>
    Effect.gen(function* () {
      const wall = page("<title>Consent</title>", {
        status: 203,
        final_url: "https://host.test/consent?next=https://example.com/",
      });
      expect(yield* statusUnder("2027-01", [wall, ok])).toEqual({ status: 200, fetches: 2 });
      expect(yield* statusUnder("2027-01", [challenge, wall])).toMatchObject({ status: 403 });
      expect(yield* statusUnder("2026-10-30", [wall, ok])).toEqual({ status: 203, fetches: 1 });
    }),
  );

  it.effect("keeps the first answer when the second fails the gate too", () =>
    Effect.gen(function* () {
      const result = yield* statusUnder("2027-01", [
        challenge,
        new TransportError({ reason: "closed" }),
      ]);
      expect(result.status).toBe(403);
    }),
  );

  it.effect("keeps the first answer when the second is a fatal error", () =>
    Effect.gen(function* () {
      const lost = new TransportError({ reason: "nxdomain" });
      expect(yield* statusUnder("2027-01", [challenge, lost])).toEqual({ status: 403, fetches: 2 });
      // A recoverable first error runs the checkers on an empty page (status 0).
      const closed = new TransportError({ reason: "closed" });
      expect(yield* statusUnder("2027-01", [closed, lost])).toEqual({ status: 0, fetches: 2 });
    }),
  );

  it.effect("does not retry a fatal first error", () =>
    Effect.gen(function* () {
      const index = yield* Ref.make(0);
      const answers = [new TransportError({ reason: "nxdomain" }), ok];
      const stub = makeStubFetcher({ page: { [url]: sequence(index, answers) } });
      const error = yield* runScan(url, {
        methodologyVersion: "2027-01",
        checkers: [recording([])],
        homepageRetryDelayMillis: 0,
      }).pipe(Effect.provide(stub.layer), Effect.flip);
      expect(error).toEqual(new ScanFetchFailed({ reason: "nxdomain" }));
      expect(yield* Ref.get(index)).toBe(1);
    }),
  );
});
