import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { checkpoint, robots, runCheck } from "./discovery-support.ts";

// The Elixir test gives the checker its category budget of 15 seconds. The
// probes have their own deadline of 12 seconds inside it.
describe("discovery deadlines", () => {
  it.effect("a stalled advertised resource preserves the completed discovery checkpoints", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runCheck(
          "https://example.com",
          '<html><body><a href="/.well-known/stalled.json">Agent resources</a></body></html>',
          {},
          {
            "https://example.com/robots.txt": robots(),
            "https://example.com/.well-known/stalled.json": Effect.never,
          },
        ),
      );
      yield* TestClock.adjust("12 seconds");
      const result = yield* Fiber.join(fiber);
      const robotsCheckpoint = checkpoint(result, "1.1");
      expect(robotsCheckpoint.status).toBe("pass");
      expect(robotsCheckpoint.score).toBe(robotsCheckpoint.max_score);
      const links = checkpoint(result, "1.9");
      expect(links.status).not.toBe("pass");
      expect(links).toMatchObject({ name: "Endpoint check timed out", max_score: 10 });
    }),
  );

  it.effect("the probes finish before the deadline when nothing stalls", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runCheck("https://example.com", "", {}, { "https://example.com/robots.txt": robots() }),
      );
      yield* TestClock.adjust("1 millis");
      const result = yield* Fiber.join(fiber);
      expect(
        Arr.every(result.checkpoints, (item) => item.name !== "Endpoint check timed out"),
      ).toBe(true);
    }),
  );

  it.effect("one DNS-AID lookup stops at its own 4-second bound", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runCheck(
          "https://example.com",
          "",
          {},
          {
            "https://example.com/robots.txt": robots(),
            "https://dns.google/resolve?name=_index._agents.example.com&type=SVCB": Effect.never,
            "https://dns.google/resolve?name=_mcp._agents.example.com&type=SVCB": {
              status: 200,
              json: {
                Status: 0,
                Answer: [{ name: "_mcp._agents.example.com.", type: 64, data: "1 ." }],
              },
            },
          },
        ),
      );
      yield* TestClock.adjust("4 seconds");
      const result = yield* Fiber.join(fiber);
      expect(checkpoint(result, "1.14")).toMatchObject({ status: "pass", score: 10 });
    }),
  );

  it.effect("a stalled robots.txt stops at 12 seconds on a site scan", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runCheck("https://example.com", "", {}, { "https://example.com/robots.txt": Effect.never }),
      );
      yield* TestClock.adjust("12 seconds");
      const result = yield* Fiber.join(fiber);
      expect(checkpoint(result, "1.1").status).not.toBe("pass");
    }),
  );

  it.effect("robots.txt delay counts inside the 12-second discovery deadline", () =>
    Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis;
      const fiber = yield* Effect.forkChild(
        runCheck(
          "https://example.com",
          '<html><body><a href="/.well-known/stalled.json">Agent resources</a></body></html>',
          {},
          {
            "https://example.com/robots.txt": Effect.delay(Effect.succeed(robots()), "8 seconds"),
            "https://example.com/.well-known/stalled.json": Effect.never,
          },
        ),
      );
      yield* TestClock.adjust("8 seconds");
      yield* TestClock.adjust("4 seconds");
      const result = yield* Fiber.join(fiber);
      expect((yield* Clock.currentTimeMillis) - started).toBe(12_000);
      expect(checkpoint(result, "1.1").status).toBe("pass");
      expect(checkpoint(result, "1.9")).toMatchObject({
        name: "Endpoint check timed out",
        max_score: 10,
      });
    }),
  );

  it.effect("a stalled robots.txt stops at 12 seconds on a page scan", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        runCheck(
          "https://example.com/article",
          "",
          {},
          { "https://example.com/robots.txt": Effect.never },
          { target: "page" },
        ),
      );
      yield* TestClock.adjust("12 seconds");
      const result = yield* Fiber.join(fiber);
      expect(checkpoint(result, "1.2").status).toBe("skip");
    }),
  );
});
