/**
 * Compares `parseCsv` with `NimbleCSV.RFC4180.parse_string/2` on generated
 * texts. `test/reference/csv.exs` writes the reference.
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { makeCsvParser, parseCsv } from "../src/Csv.ts";

const Case = Schema.Struct({
  text: Schema.String,
  output: Schema.Union([
    Schema.Struct({ rows: Schema.Array(Schema.Array(Schema.String)) }),
    Schema.Struct({ error: Schema.Literal(true) }),
  ]),
});

const texts = import.meta.glob<string>("./fixtures/csv-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Case)))(
    texts["./fixtures/csv-reference.json"],
  ),
);

describe("parseCsv against NimbleCSV", () => {
  it("gives the NimbleCSV rows or error for every generated text", () => {
    for (const entry of reference) {
      const actual = Option.match(parseCsv(entry.text), {
        onNone: () => ({ error: true }),
        onSome: (rows) => ({ rows }),
      });
      expect(actual, entry.text).toStrictEqual(entry.output);
    }
    expect(reference.length).toBeGreaterThan(4_000);
  });

  it("gives the same answer for each split of a text into two parts", () => {
    for (const entry of reference) {
      for (let cut = 0; cut <= entry.text.length; cut += 1) {
        const rows: Array<ReadonlyArray<string>> = [];
        const parser = makeCsvParser((row) => {
          rows.push(row);
          return "continue";
        });
        const valid =
          parser.push(Str.slice(entry.text, 0, cut)) &&
          parser.push(Str.slice(entry.text, cut)) &&
          parser.end();
        expect(valid ? { rows } : { error: true }, `${entry.text} at ${cut}`).toStrictEqual(
          entry.output,
        );
      }
    }
  });

  it("stops when a row callback stops", () => {
    const seen: Array<ReadonlyArray<string>> = [];
    const parser = makeCsvParser((row) => {
      seen.push(row);
      return "stop";
    });
    expect(parser.push("a\nb\n")).toBe(false);
    expect(parser.end()).toBe(false);
    expect(seen).toEqual([["a"]]);
  });
});
