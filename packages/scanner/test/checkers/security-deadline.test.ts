import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Str from "effect/String";
import * as TestClock from "effect/testing/TestClock";
import { notMeasuredTimeout } from "../../src/checker-rules.ts";
import { securityProbeTimeout } from "../../src/checkers/security.ts";
import { checkerRules202701 } from "../../src/methodology-2027-01.ts";
import { makeStubFetcher } from "../support/stub-fetcher.ts";
import { apiEndpoint, runSecurity, securityCheckpoint, securityInput } from "./security-support.ts";

describe("security deadlines and auth requests", () => {
  it.effect("does not request /auth.md under 2027-01", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher();
      yield* runSecurity(securityInput({ rules: checkerRules202701 }), stub);
      const authMdCalls = Arr.filter(stub.calls, (call) => Str.endsWith(call.url, "/auth.md"));
      expect(authMdCalls).toEqual([]);
    }),
  );

  it.effect("a stalled OAuth discovery fetch stops at 12 seconds and preserves other checks", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        json: {
          "https://example.com/.well-known/oauth-authorization-server": Effect.never,
        },
      });
      const fiber = yield* Effect.forkChild(
        runSecurity(securityInput({ rules: checkerRules202701 }), stub),
      );
      yield* TestClock.adjust(securityProbeTimeout);
      const result = yield* Fiber.join(fiber);
      const https = securityCheckpoint(result, "5.1");
      expect(https.status).toBe("pass");
      const auth = securityCheckpoint(result, "ia.agent-auth-metadata");
      expect(auth).toMatchObject({
        status: "skip",
        reason_code: notMeasuredTimeout,
      });
    }),
  );

  it.effect("a stalled CORS probe stops at 12 seconds and preserves other checks", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher({
        corsProbe: {
          [apiEndpoint]: Effect.never,
        },
      });
      const fiber = yield* Effect.forkChild(
        runSecurity(
          securityInput({
            rules: checkerRules202701,
            surfaces: ["website", "api"],
            apiEndpoint,
          }),
          stub,
        ),
      );
      yield* TestClock.adjust(securityProbeTimeout);
      const result = yield* Fiber.join(fiber);
      const cors = securityCheckpoint(result, "5.7");
      expect(cors).toMatchObject({
        status: "skip",
        reason_code: notMeasuredTimeout,
      });
      expect(securityCheckpoint(result, "5.1").status).toBe("pass");
      expect(securityCheckpoint(result, "ia.agent-auth-metadata").reason_code).not.toBe(
        notMeasuredTimeout,
      );
    }),
  );

  it.effect("the probes finish before the deadline when nothing stalls", () =>
    Effect.gen(function* () {
      const stub = makeStubFetcher();
      const fiber = yield* Effect.forkChild(
        runSecurity(securityInput({ rules: checkerRules202701 }), stub),
      );
      yield* TestClock.adjust("1 millis");
      const result = yield* Fiber.join(fiber);
      expect(
        Arr.every(
          result.checkpoints,
          (item) =>
            item.name !== "Endpoint check timed out" && item.reason_code !== notMeasuredTimeout,
        ),
      ).toBe(true);
    }),
  );
});
