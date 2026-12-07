import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  base64UrlUnpadded,
  monotonicMillis,
  Nondeterminism,
  randomToken,
} from "../src/nondeterminism.ts";

describe("base64UrlUnpadded", () => {
  // Each expectation is `Base.url_encode64(bytes, padding: false)` on Elixir 1.20.5.
  it.each([
    [[], ""],
    [[0], "AA"],
    [[251, 255], "-_8"],
    [[1, 2, 3], "AQID"],
    [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], "AAECAwQFBgcICQoL"],
    [[255, 254, 253, 252], "__79_A"],
  ])("encodes %j as %s", (bytes, expected) => {
    expect(base64UrlUnpadded(Uint8Array.from(bytes))).toBe(expected);
  });
});

describe("Nondeterminism", () => {
  it.effect("gives a 16-character URL-safe token for 12 random bytes", () =>
    Effect.gen(function* () {
      const token = yield* randomToken("test.token", 12);
      expect(token).toMatch(/^[A-Za-z0-9_-]{16}$/);
    }),
  );

  it.effect("reads the monotonic clock of Effect", () =>
    Effect.gen(function* () {
      const before = yield* monotonicMillis("test.clock");
      yield* TestClock.adjust("1500 millis");
      const after = yield* monotonicMillis("test.clock");
      expect(after - before).toBe(1500);
    }),
  );

  it.effect("uses a provided source with the label of each call", () =>
    Effect.gen(function* () {
      const labels: Array<string> = [];
      const token = yield* randomToken("discovery.soft_404_missing_path", 12).pipe(
        Effect.provideService(Nondeterminism, {
          randomToken: (label) => Effect.sync(() => (labels.push(label), "recorded")),
          monotonicMillis: () => Effect.succeed(42),
        }),
      );
      expect(token).toBe("recorded");
      expect(labels).toEqual(["discovery.soft_404_missing_path"]);
    }),
  );
});
