/** Regression: a deeply nested source body gives a typed refusal, not a defect. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Str from "effect/String";
import { crawlerIdentities } from "../src/Registry.ts";
import { parseSource } from "../src/Sources.ts";

describe("regression: parseSource on deep JSON", () => {
  it.effect("does not die on 1 000 000 nested arrays", () =>
    Effect.gen(function* () {
      const google = Option.getOrThrow(Arr.head(crawlerIdentities));
      const body = new TextEncoder().encode(
        `{"creationTime":"2026-07-01T00:00:00Z","x":${Str.repeat("[", 1_000_000)}${Str.repeat("]", 1_000_000)},"prefixes":[{"ipv4Prefix":"8.8.8.0/24"}]}`,
      );
      const exit = yield* Effect.exit(parseSource(google, body, 0));
      expect(Exit.hasDies(exit)).toBe(false);
    }),
  );
});
