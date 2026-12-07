/** The request budget, the deadline and the body limit of one tool run. */
import { describe, expect, it } from "@effect/vitest";
import { FetcherConfigOverride } from "@isagentready/scanner/fetcher";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { withToolBudget } from "../src/internal/Budget.ts";
import { RequestBudgetExceeded } from "../src/Errors.ts";
import { makeStub, page } from "./support/stub-fetcher.ts";

const budget = { maxRequests: 2, deadline: "5 seconds", maxBodyBytes: 1234 } as const;

describe("withToolBudget", () => {
  it.effect("refuses the request over the budget before it reaches the fetcher", () => {
    const stub = makeStub({ page: { "https://example.com/": page("ok") } });
    return Effect.gen(function* () {
      const error = yield* Effect.flip(
        withToolBudget(budget, (fetches) =>
          Effect.gen(function* () {
            yield* fetches.page("https://example.com/");
            yield* fetches.page("https://example.com/");
            yield* fetches.page("https://example.com/");
          }),
        ),
      );
      expect(error).toEqual(new RequestBudgetExceeded({ budget: 2 }));
      expect(stub.calls).toHaveLength(2);
    }).pipe(Effect.provide(stub.layer));
  });

  it.effect("keeps refusing after a refused request", () => {
    const stub = makeStub({ page: { "https://example.com/": page("ok") } });
    return Effect.gen(function* () {
      const refusals = yield* withToolBudget(budget, (fetches) =>
        Effect.gen(function* () {
          yield* fetches.page("https://example.com/");
          yield* fetches.page("https://example.com/");
          const third = yield* Effect.flip(fetches.page("https://example.com/"));
          const fourth = yield* Effect.flip(fetches.page("https://example.com/"));
          return [third, fourth];
        }),
      );
      expect(refusals).toEqual([
        new RequestBudgetExceeded({ budget: 2 }),
        new RequestBudgetExceeded({ budget: 2 }),
      ]);
      expect(stub.calls).toHaveLength(2);
    }).pipe(Effect.provide(stub.layer));
  });

  it.effect("gives each request the body limit of the budget", () =>
    Effect.gen(function* () {
      const seen: Array<number | undefined> = [];
      const stub = makeStub({
        page: {
          "https://example.com/": Effect.map(Effect.service(FetcherConfigOverride), (override) => {
            seen.push(override.maxBodySize);
            return page("ok");
          }),
        },
      });
      yield* withToolBudget(budget, (fetches) => fetches.page("https://example.com/")).pipe(
        Effect.provide(stub.layer),
      );
      expect(seen).toEqual([1234]);
    }),
  );

  it.effect("returns a fetch error as a value", () =>
    Effect.gen(function* () {
      const result = yield* withToolBudget(budget, (fetches) =>
        fetches.page("https://down.example/"),
      );
      expect(Result.isFailure(result)).toBe(true);
    }).pipe(Effect.provide(makeStub({}).layer)),
  );
});
