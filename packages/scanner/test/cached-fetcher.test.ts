/** Port of `test/isagentready/scanning/cached_fetcher_test.exs`. */
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { makeCachedFetcher, makeFetchCache } from "../src/cached-fetcher.ts";
import { StubFailure, UnsupportedFetcherOperation } from "../src/fetch-errors.ts";
import { makeStubFetcher, textResult } from "./support/stub-fetcher.ts";

const url = "https://example.com/auth.md";

describe("CachedFetcher", () => {
  it.effect("coalesces parallel identical fetches within one scan cache", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        text: {
          [url]: Effect.sleep(50).pipe(
            Effect.as(textResult("# Auth", { content_type: "text/markdown" })),
          ),
        },
      });
      const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
      const fiber = yield* Effect.forkChild(
        Effect.all([cached.fetchText(url), cached.fetchText(url)], { concurrency: "unbounded" }),
      );
      yield* TestClock.adjust(50);
      const results = yield* Fiber.join(fiber);
      expect(results[0].content_type).toBe("text/markdown");
      expect(results[1].content_type).toBe("text/markdown");
      expect(stub.count("fetchText", url)).toBe(1);
    }),
  );

  it.effect("caches a typed failure, as the Elixir {:error, reason} value", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher();
      const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
      expect(yield* Effect.flip(cached.fetchJson(url))).toEqual(
        new StubFailure({ reason: "not_found" }),
      );
      expect(yield* Effect.flip(cached.fetchJson(url))).toEqual(
        new StubFailure({ reason: "not_found" }),
      );
      expect(stub.count("fetchJson", url)).toBe(1);
    }),
  );

  it.effect(
    "falls back to the same-origin page fetch when the upstream lacks the same-site call",
    () =>
      Effect.gen(function* () {
        const answer = {
          body: "<p>docs</p>",
          headers: {},
          status: 200,
          final_url: "https://docs.example.com/",
        };
        const stub = makeStubFetcher({
          pageSameOrigin: { "https://docs.example.com/": answer },
          unsupported: ["fetchPageSameSite"],
        });
        const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
        expect(
          yield* cached.fetchPageSameSite("https://docs.example.com/", "https://example.com/"),
        ).toEqual(answer);
        expect(stub.count("fetchPageSameOrigin", "https://docs.example.com/")).toBe(1);
        expect(stub.count("fetchPageSameSite", "https://docs.example.com/")).toBe(0);
      }),
  );

  describe("when the fetch owner dies", () => {
    const stalling = Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      let attempts = 0;
      const stub = makeStubFetcher({
        text: {
          [url]: Effect.suspend(() => {
            attempts += 1;
            return attempts === 1
              ? Effect.andThen(Deferred.succeed(started, undefined), Effect.never)
              : Effect.succeed(textResult("fresh"));
          }),
        },
      });
      const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
      const owner = yield* Effect.forkChild(cached.fetchText(url));
      yield* Deferred.await(started);
      return { cached, owner, stub };
    });

    it.effect("a waiter that arrives later fetches again at once", () =>
      Effect.gen(function* () {
        const { cached, owner } = yield* stalling;
        yield* Fiber.interrupt(owner);
        expect((yield* cached.fetchText(url)).body).toBe("fresh");
      }),
    );

    it.effect("a waiter that already waits fetches again at once", () =>
      Effect.gen(function* () {
        const { cached, owner } = yield* stalling;
        const waiter = yield* Effect.forkChild(cached.fetchText(url));
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(owner);
        expect((yield* Fiber.join(waiter)).body).toBe("fresh");
      }),
    );

    it.effect("the retried result is cached for later callers", () =>
      Effect.gen(function* () {
        const { cached, owner, stub } = yield* stalling;
        yield* Fiber.interrupt(owner);
        expect((yield* cached.fetchText(url)).body).toBe("fresh");
        expect((yield* cached.fetchText(url)).body).toBe("fresh");
        expect(stub.count("fetchText", url)).toBe(2);
      }),
    );

    it.effect("a waiter fetches for itself after 10 seconds", () =>
      Effect.gen(function* () {
        const { cached } = yield* stalling;
        const waiter = yield* Effect.forkChild(cached.fetchText(url));
        yield* TestClock.adjust(10_000);
        expect((yield* Fiber.join(waiter)).body).toBe("fresh");
      }),
    );
  });

  it.effect("never caches or coalesces stateful protocol POSTs", () =>
    Effect.gen(function* () {
      let call = 0;
      const stub = makeStubFetcher({
        post: {
          "https://example.com/mcp": Effect.sync(() => {
            call += 1;
            return {
              final_url: "https://example.com/mcp",
              headers: {},
              status: 200,
              body: { call },
            };
          }),
        },
      });
      const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
      expect((yield* cached.postJson("https://example.com/mcp", {})).body).toEqual({ call: 1 });
      expect((yield* cached.postJson("https://example.com/mcp", {})).body).toEqual({ call: 2 });
      const headers = [
        ["mcp-protocol-version", "2026-07-28"],
        ["mcp-method", "server/discover"],
      ] as const;
      expect((yield* cached.postJson("https://example.com/mcp", {}, { headers })).body).toEqual({
        call: 3,
      });
      expect((yield* cached.postJson("https://example.com/mcp", {}, { headers })).body).toEqual({
        call: 4,
      });
    }),
  );

  it.effect("same-origin operations fail closed when an adapter lacks the guarded operation", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        page: {
          "https://example.com": {
            body: "",
            headers: {},
            status: 200,
            final_url: "https://example.com",
          },
        },
        unsupported: ["fetchPageSameOrigin", "fetchTextSameOrigin", "fetchPageSameSite"],
      });
      const cached = makeCachedFetcher(stub.fetcher, yield* makeFetchCache);
      expect(yield* Effect.flip(cached.fetchPageSameOrigin("https://example.com"))).toEqual(
        new UnsupportedFetcherOperation({}),
      );
      expect(
        yield* Effect.flip(cached.fetchTextSameOrigin("https://example.com/llms.txt")),
      ).toEqual(new UnsupportedFetcherOperation({}));
      expect(
        yield* Effect.flip(
          cached.fetchPageSameSite("https://docs.example.com/", "https://example.com/"),
        ),
      ).toEqual(new UnsupportedFetcherOperation({}));
      expect(stub.count("fetchPage", "https://example.com")).toBe(0);
    }),
  );
});
