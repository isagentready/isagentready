import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";
import { decodeJsonLiterals } from "@isagentready/scanner/json";
import { canonicalJson, formatFloat, sha256 } from "../src/Canonical.ts";

// Written by test/reference/canonical.exs with Jason and the copy of `canonical_json/1`.
const Reference = Schema.Struct({
  floats: Schema.Array(Schema.Struct({ bits: Schema.String, text: Schema.String })),
  json: Schema.Array(
    Schema.Struct({ text: Schema.String, canonical: Schema.String, sha256: Schema.String }),
  ),
});

const texts = import.meta.glob<string>("./fixtures/canonical-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const cases = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Reference))(
    texts["./fixtures/canonical-reference.json"],
  ),
);

const doubleOf = (bits: string): number => {
  const bytes = Result.getOrThrow(Hex.decode(bits));
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat64(0);
};

describe("Erlang short floats", () => {
  it("writes each reference float as Jason does", () => {
    const differences = Arr.filter(
      cases.floats,
      (entry) => formatFloat(doubleOf(entry.bits)) !== entry.text,
    );
    expect(
      Arr.map(differences, (entry) => [entry.text, formatFloat(doubleOf(entry.bits))]),
    ).toEqual([]);
    expect(cases.floats.length).toBeGreaterThan(4000);
  });
});

describe("canonical_json/1", () => {
  it.effect("writes each reference text and its hash as Elixir does", () =>
    Effect.gen(function* () {
      const differences: Array<readonly [string, string, string]> = [];
      for (const entry of cases.json) {
        const decoded = decodeJsonLiterals(entry.text);
        const expected = new TextDecoder().decode(
          Result.getOrThrow(Base64.decode(entry.canonical)),
        );
        const actual = Result.isSuccess(decoded) ? canonicalJson(decoded.success) : "decode failed";
        const digest = Hex.encode(yield* sha256(actual));
        if (actual !== expected || digest !== entry.sha256) {
          differences.push([entry.text, expected, actual]);
        }
      }
      expect(differences).toEqual([]);
      expect(cases.json.length).toBeGreaterThan(600);
    }),
  );
});
