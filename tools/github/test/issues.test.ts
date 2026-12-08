import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { GithubCheckError } from "../src/errors.ts";
import { githubIssueLookup, type IssueLookup, untrackedDeferrals } from "../src/issues.ts";

const REPOSITORY = "isagentready/isagentready";

/** A client that gives each request the answer of `respond`. */
const clientLayer = (respond: () => Response): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, respond()))),
  );

describe("githubIssueLookup", () => {
  it.effect("answers true for an issue and false for a pull request or a missing number", () =>
    Effect.gen(function* () {
      const lookup = githubIssueLookup("token");
      const issue = yield* lookup(REPOSITORY, 5).pipe(
        Effect.provide(clientLayer(() => Response.json({ number: 5, html_url: "https://x.test" }))),
      );
      const pullRequest = yield* lookup(REPOSITORY, 6).pipe(
        Effect.provide(
          clientLayer(() =>
            Response.json({ number: 6, html_url: "https://x.test", pull_request: {} }),
          ),
        ),
      );
      const missing = yield* lookup(REPOSITORY, 7).pipe(
        Effect.provide(clientLayer(() => new Response("{}", { status: 404 }))),
      );
      expect([issue, pullRequest, missing]).toEqual([true, false, false]);
    }),
  );

  it.effect(
    "fails, and does not blame the description, when GitHub answers for another number",
    () =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          githubIssueLookup("token")(REPOSITORY, 5).pipe(
            Effect.provide(
              clientLayer(() => Response.json({ number: 99, html_url: "https://x.test" })),
            ),
          ),
        );
        expect(Exit.isFailure(exit)).toBe(true);
      }),
  );

  it.effect("fails when the body does not arrive within the time limit", () =>
    Effect.gen(function* () {
      // The headers arrive at once. The body never arrives.
      const stalled = (): Response =>
        new Response(new ReadableStream({ start: () => undefined }), { status: 200 });
      const fiber = yield* Effect.forkChild(
        Effect.exit(
          githubIssueLookup("token")(REPOSITORY, 5).pipe(Effect.provide(clientLayer(stalled))),
        ),
      );
      yield* TestClock.adjust("11 seconds");
      const exit = yield* Fiber.join(fiber);
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});

describe("untrackedDeferrals and a failed lookup", () => {
  it.effect("accepts a deferral when a reference before the failed one tracks it", () =>
    Effect.gen(function* () {
      const requests: Array<number> = [];
      const failing: IssueLookup = (_repository, number) =>
        Effect.suspend(() => {
          requests.push(number);
          return Effect.fail(new GithubCheckError({ message: "503" }));
        });
      const result = yield* untrackedDeferrals(
        ["A separate change (isagentready/other#4, then #8)."],
        REPOSITORY,
        failing,
      );
      expect(result).toEqual([]);
      expect(requests).toEqual([]);
    }),
  );

  it.effect("stops at the first issue of this repository", () =>
    Effect.gen(function* () {
      const requests: Array<number> = [];
      const lookup: IssueLookup = (_repository, number) =>
        Effect.suspend(() => {
          requests.push(number);
          return number === 3
            ? Effect.succeed(true)
            : Effect.fail(new GithubCheckError({ message: "503" }));
        });
      const result = yield* untrackedDeferrals(["A separate change (#3, #9)."], REPOSITORY, lookup);
      expect(result).toEqual([]);
      expect(requests).toEqual([3]);
    }),
  );
});
