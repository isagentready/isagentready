import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import { checkContentContracts } from "../../../src/checkers/discovery/content.ts";
import { makeStubFetcher } from "../../support/stub-fetcher.ts";

const base = "https://example.com";

const detectPricing = (html: string): Effect.Effect<boolean> => {
  const stub = makeStubFetcher();
  return Effect.map(
    checkContentContracts(base, html).pipe(Effect.provide(stub.layer)),
    (item) =>
      item.status !== "skip" && Arr.some(stub.calls, (call) => call.url === `${base}/pricing.md`),
  );
};

describe("content contracts pricing symbol detection (1.12)", () => {
  it.effect(
    "matches ASCII dollar, euro, pound, and Elixir byte-mode multibyte tails before a digit",
    () =>
      Effect.gen(function* () {
        expect(yield* detectPricing("<p>$9</p>")).toBe(true);
        expect(yield* detectPricing("<p>$ 9</p>")).toBe(true);
        expect(yield* detectPricing("<p>€12</p>")).toBe(true);
        expect(yield* detectPricing("<p>£\t4</p>")).toBe(true);
        // U+00E3 (ã) ends with UTF-8 byte 0xA3, matching Elixir byte-mode `[$€£]`.
        expect(yield* detectPricing("<p>ã 5</p>")).toBe(true);
        // U+1F602 (😂) is a surrogate pair whose last UTF-8 byte is 0x82.
        expect(yield* detectPricing("<p>😂5</p>")).toBe(true);
        // Non-matching multibyte character right before a valid currency symbol still matches.
        expect(yield* detectPricing("<p>é$7</p>")).toBe(true);
        expect(yield* detectPricing("<p>é9 €8</p>")).toBe(true);
      }),
  );

  it.effect("does not match when spacing, character class, or position does not qualify", () =>
    Effect.gen(function* () {
      expect(yield* detectPricing("")).toBe(false);
      expect(yield* detectPricing("<p>5</p>")).toBe(false);
      expect(yield* detectPricing("<p>$  9</p>")).toBe(false);
      expect(yield* detectPricing("<p>é5</p>")).toBe(false);
      expect(yield* detectPricing("<p>😀 5</p>")).toBe(false);
      expect(yield* detectPricing("<p>€a5</p>")).toBe(false);
    }),
  );
});
