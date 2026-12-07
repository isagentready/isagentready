/**
 * The semantics checker against the Elixir oracle: each page of the Elixir
 * tests (recorded with a call trace) and of `extra-cases.json`. Each
 * checkpoint must equal the Elixir checkpoint: the same keys, `null` where
 * Elixir has `nil`, and the same values. The decoded JSON objects have no
 * prototype, so the test compares the key sets and then the values. Only the
 * cases in `expectedDifferences` differ.
 *
 * Regenerate the oracle with `oracle.exs` (the command is at its top).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import { checkSemantics } from "../../src/checkers/semantics.ts";
import { oracleCases } from "./semantics/fixture.ts";

/**
 * The cases where the port gives another result than Elixir on purpose, with
 * the checkpoints that change. The expected values are in `semantics.test.ts`.
 */
const expectedDifferences: Readonly<Record<string, ReadonlyArray<string>>> = {
  // The browser tree: with scripting off, `<main>` cannot stay in a `noscript`
  // element of the head, so the parser moves it into the body, where it is visible.
  "regions: main inside template and noscript": ["3.2", "3.3", "3.4"],
  // A deliberate correction (accname 1.2, step 2B): inside an `aria-labelledby`
  // traversal, a nested `aria-labelledby` does not count. Elixir follows it.
  "labels: nested labelledby on a named element in a landmark label": ["3.4"],
  "labels: nested labelledby on a named element in a form label": ["3.9"],
};

/** The own keys of an object, sorted. */
const keysOf = (value: object): ReadonlyArray<string> =>
  Arr.sort(Rec.keys({ ...value }), Str.Order);

describe("semantics checker parity with the Elixir oracle", () => {
  it("has the oracle cases", () => {
    expect(oracleCases.length).toBeGreaterThan(200);
  });

  for (const oracleCase of oracleCases) {
    const differing = expectedDifferences[oracleCase.name] ?? [];
    it(`matches Elixir: ${oracleCase.name}`, () => {
      const result = checkSemantics(oracleCase.html);
      expect(Arr.map(result.checkpoints, (checkpoint) => checkpoint.id)).toEqual(
        Arr.map(oracleCase.checkpoints, (checkpoint) => checkpoint["id"]),
      );
      for (const expected of oracleCase.checkpoints) {
        const actual = Option.getOrNull(
          Arr.findFirst(result.checkpoints, (checkpoint) => checkpoint.id === expected["id"]),
        );
        if (Arr.contains(differing, actual?.id ?? "")) {
          expect(actual).not.toEqual(expected);
        } else {
          expect(keysOf(actual ?? {})).toEqual(keysOf(expected));
          expect(actual).toEqual(expected);
        }
      }
      if (differing.length === 0) {
        expect(result.score).toBe(oracleCase.score);
        expect(result.max_score).toBe(oracleCase.maxScore);
      }
    });
  }
});
