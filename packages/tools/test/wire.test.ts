import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import {
  EmptyInput,
  InputTooLarge,
  InvalidTarget,
  NotHtml,
  NotRobotsTxt,
  RequestBudgetExceeded,
  RobotsServerError,
  ToolRateLimited,
  ToolTimeout,
  UnexpectedStatus,
  Unreachable,
} from "../src/Errors.ts";
import { prepaidToolQuota, spendToolQuota } from "../src/Quota.ts";
import { validatePastedInput } from "../src/StructuredDataValidator.ts";
import { testPastedRobots } from "../src/RobotsTester.ts";
import {
  failureStatus,
  maxWireFieldUnits,
  RobotsFetchPayload,
  RobotsReply,
  StructuredDataReply,
  toolFailure,
  type ToolError,
} from "../src/Wire.ts";

const caller = { sessionId: "s1", clientIp: "198.51.100.1" };

describe("prepaidToolQuota", () => {
  it.effect("allows one unit and refuses each later one", () =>
    Effect.gen(function* () {
      yield* spendToolQuota("fetch", caller);
      expect(yield* Effect.flip(spendToolQuota("fetch", caller))).toEqual(
        new ToolRateLimited({ retryAfterSeconds: 3_600 }),
      );
    }).pipe(Effect.provide(prepaidToolQuota)),
  );

  it.effect("gives each run its own unit", () =>
    Effect.gen(function* () {
      yield* spendToolQuota("paste", caller).pipe(Effect.provide(prepaidToolQuota));
      yield* spendToolQuota("paste", caller).pipe(Effect.provide(prepaidToolQuota));
    }),
  );
});

describe("toolFailure", () => {
  const cases: ReadonlyArray<readonly [ToolError, unknown, number]> = [
    [new InvalidTarget(), { _tag: "InvalidTarget" }, 422],
    [new EmptyInput(), { _tag: "EmptyInput" }, 422],
    [new InputTooLarge({ maxBytes: 65_536 }), { _tag: "InputTooLarge", maxBytes: 65_536 }, 422],
    [
      new ToolRateLimited({ retryAfterSeconds: 90 }),
      { _tag: "ToolRateLimited", retryAfterSeconds: 90 },
      429,
    ],
    [new ToolTimeout(), { _tag: "ToolTimeout" }, 504],
    [new RequestBudgetExceeded({ budget: 12 }), { _tag: "RequestBudgetExceeded", budget: 12 }, 504],
    [new Unreachable(), { _tag: "Unreachable" }, 502],
    [new UnexpectedStatus({ status: 404 }), { _tag: "UnexpectedStatus", status: 404 }, 502],
    [new RobotsServerError({ status: 503 }), { _tag: "RobotsServerError", status: 503 }, 502],
    [new NotRobotsTxt(), { _tag: "NotRobotsTxt" }, 502],
    [new NotHtml(), { _tag: "NotHtml" }, 502],
  ];

  it("maps each entry point error to its wire form and status", () => {
    for (const [error, wire, status] of cases) {
      const failure = toolFailure(error);
      expect(failure).toEqual(wire);
      expect(failureStatus(failure)).toBe(status);
    }
    expect(failureStatus({ _tag: "ToolsBusy" })).toBe(503);
  });
});

describe("the reply schemas", () => {
  it.effect("encode the result of an entry point without loss", () =>
    Effect.gen(function* () {
      const robots = yield* testPastedRobots({
        caller,
        body: "User-agent: GPTBot\nDisallow: /private\n",
        path: "/private/x",
      }).pipe(Effect.provide(prepaidToolQuota));
      const robotsReply = { _tag: "Completed" as const, result: robots };
      const robotsJson = Schema.fromJsonString(RobotsReply);
      const robotsText = yield* Schema.encodeEffect(robotsJson)(robotsReply);
      expect(yield* Schema.decodeEffect(robotsJson)(robotsText)).toEqual(robotsReply);

      const check = yield* validatePastedInput({
        caller,
        body: '{"@context":"https://schema.org","@type":"Product"} trailing',
      }).pipe(Effect.provide(prepaidToolQuota));
      const reply = { _tag: "Completed" as const, result: check };
      const json = Schema.fromJsonString(StructuredDataReply);
      const text = yield* Schema.encodeEffect(json)(reply);
      expect(yield* Schema.decodeEffect(json)(text)).toEqual(reply);
    }),
  );

  it("refuses a field over the wire limit", () => {
    const decode = Schema.decodeUnknownExit(RobotsFetchPayload);
    expect(decode({ url: "example.com", path: null })._tag).toBe("Success");
    expect(decode({ url: Str.repeat("x", maxWireFieldUnits + 1), path: null })._tag).toBe(
      "Failure",
    );
  });
});
