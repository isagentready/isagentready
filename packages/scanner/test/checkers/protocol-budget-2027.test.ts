/**
 * The fixed budget of the protocol discovery stage under `2027-01`
 * (owner decision 4 of 2026-12-05: 10 s, not 7 s).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type { CheckerInput } from "../../src/checker.ts";
import type { Checkpoint } from "../../src/checkpoint.ts";
import { checkAgentProtocols } from "../../src/checkers/agent-protocols.ts";
import type { JsonValue } from "../../src/json.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";

const origin = "https://example.com";
const cardUrl = origin + "/.well-known/agent-card.json";
const agentCard: JsonValue = {
  name: "Example agent",
  description: "An example agent.",
  url: origin + "/a2a",
  version: "1.0.0",
  capabilities: {},
  skills: [{ id: "search", name: "Search", description: "Searches the site." }],
};

const input: CheckerInput = {
  url: origin,
  requestedUrl: origin,
  finalUrl: origin,
  pageStatus: 200,
  html: "",
  headers: {},
  surfaces: ["website"],
  apiEndpoint: null,
  completed: [],
  rules: checkerRules202701,
  fetchResult: { original_url: origin, final_url: origin, redirect_chain: [], ssl_valid: true },
};

const a2aAfter = (millis: number): Effect.Effect<Checkpoint | undefined> =>
  Effect.gen(function* () {
    const stub = makeStubFetcher({
      json: { [cardUrl]: Effect.as(Effect.sleep(millis), agentCard) },
    });
    const fiber = yield* Effect.forkChild(
      checkAgentProtocols(input).pipe(Effect.provide(stub.layer)),
    );
    yield* TestClock.adjust(30_000);
    const result = yield* Fiber.join(fiber);
    return Arr.findFirst(result.checkpoints, (checkpoint) => checkpoint.id === "4.3").pipe(
      (found) => (found._tag === "Some" ? found.value : undefined),
    );
  });

describe("the protocol discovery budget of 2027-01", () => {
  it.effect("measures an agent card that answers after 9 seconds", () =>
    Effect.gen(function* () {
      const a2a = yield* a2aAfter(9_000);
      expect(a2a?.reason_code).not.toBe("not_measured_timeout");
      expect(a2a?.status).not.toBe("skip");
    }),
  );

  it.effect("does not measure an agent card that answers after 10 seconds", () =>
    Effect.gen(function* () {
      const a2a = yield* a2aAfter(10_001);
      expect(a2a?.status).toBe("skip");
      expect(a2a?.reason_code).toBe("not_measured_timeout");
    }),
  );
});
