/** The free-tool buckets of `RateLimit.check_tools/2` and `check_tool_pastes/2`. */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ToolRateLimited } from "../src/Errors.ts";
import { memoryToolQuota, spendToolQuota, toolBuckets } from "../src/Quota.ts";

describe("toolBuckets", () => {
  it("uses the session bucket first, then the IP bucket", () => {
    expect(toolBuckets("fetch", { sessionId: "s1", clientIp: "198.51.100.1" })).toEqual([
      { key: "tools_session:s1", limit: 30, windowMillis: 3_600_000 },
      { key: "tools:198.51.100.1", limit: 120, windowMillis: 3_600_000 },
    ]);
    expect(toolBuckets("paste", { sessionId: "s1", clientIp: "198.51.100.1" })).toEqual([
      { key: "tool_pastes_session:s1", limit: 120, windowMillis: 3_600_000 },
      { key: "tool_pastes:198.51.100.1", limit: 600, windowMillis: 3_600_000 },
    ]);
  });

  it("counts only the IP bucket without a session", () => {
    for (const sessionId of [null, ""]) {
      expect(toolBuckets("fetch", { sessionId, clientIp: "198.51.100.1" })).toEqual([
        { key: "tools:198.51.100.1", limit: 120, windowMillis: 3_600_000 },
      ]);
    }
  });
});

describe("memoryToolQuota", () => {
  it.effect("stops at the IP ceiling across sessions and resets with the window", () =>
    Effect.gen(function* () {
      for (let index = 0; index < 120; index += 1) {
        yield* spendToolQuota("fetch", { sessionId: `s${index}`, clientIp: "198.51.100.1" });
      }
      yield* TestClock.adjust("10 minutes");
      expect(
        yield* Effect.flip(spendToolQuota("fetch", { sessionId: "new", clientIp: "198.51.100.1" })),
      ).toEqual(new ToolRateLimited({ retryAfterSeconds: 3000 }));
      yield* spendToolQuota("fetch", { sessionId: "other", clientIp: "198.51.100.2" });
      yield* TestClock.adjust("50 minutes");
      yield* spendToolQuota("fetch", { sessionId: "new", clientIp: "198.51.100.1" });
    }).pipe(Effect.provide(memoryToolQuota)),
  );

  it.effect("rounds the retry time down, as Hammer does", () =>
    Effect.gen(function* () {
      const caller = { sessionId: null, clientIp: "198.51.100.9" };
      for (let index = 0; index < 120; index += 1) {
        yield* spendToolQuota("fetch", caller);
      }
      yield* TestClock.adjust(3_598_500);
      expect(yield* Effect.flip(spendToolQuota("fetch", caller))).toEqual(
        new ToolRateLimited({ retryAfterSeconds: 1 }),
      );
      yield* TestClock.adjust(1_000);
      expect(yield* Effect.flip(spendToolQuota("fetch", caller))).toEqual(
        new ToolRateLimited({ retryAfterSeconds: 0 }),
      );
    }).pipe(Effect.provide(memoryToolQuota)),
  );

  it.effect("keeps the fetch and the paste buckets apart", () =>
    Effect.gen(function* () {
      const caller = { sessionId: "s", clientIp: "198.51.100.1" };
      for (let index = 0; index < 30; index += 1) {
        yield* spendToolQuota("fetch", caller);
      }
      expect(yield* Effect.flip(spendToolQuota("fetch", caller))).toBeInstanceOf(ToolRateLimited);
      yield* spendToolQuota("paste", caller);
    }).pipe(Effect.provide(memoryToolQuota)),
  );
});
