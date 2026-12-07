/**
 * Compares `parseSearchConsole` with `SearchConsoleImporter.parse_paths/3` on
 * generated exports. `test/reference/search-console.exs` writes the
 * reference. Each export goes in as chunks of a size that changes per case,
 * so the streamed read is checked at many chunk boundaries.
 *
 * Three deliberate differences give `invalid_value` where Elixir did not:
 * a NaN (Elixir raised `Decimal.Error`), an infinite value, and a count
 * above 2^53 (Elixir accepted both). D1 cannot store them exactly.
 */
import { formatIsoDate } from "@isagentready/scanner/iso8601";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { parseSearchConsole } from "../src/SearchConsole.ts";

const Decimal = Schema.Tuple([Schema.Finite, Schema.String, Schema.Finite]);

const Case = Schema.Struct({
  dates: Schema.String,
  filters: Schema.String,
  property: Schema.String,
  output: Schema.Union([
    Schema.Struct({
      ok: Schema.Struct({
        metrics: Schema.Array(
          Schema.Struct({
            date: Schema.String,
            clicks: Schema.Finite,
            impressions: Schema.Finite,
            ctr: Decimal,
            position: Decimal,
          }),
        ),
        scope: Schema.Record(Schema.String, Schema.String),
        accepted_rows: Schema.Finite,
        date_from: Schema.String,
        date_to: Schema.String,
      }),
    }),
    Schema.Struct({ error: Schema.String }),
    Schema.Struct({ raise: Schema.String }),
  ]),
});

const texts = import.meta.glob<string>("./fixtures/search-console-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Case)))(
    texts["./fixtures/search-console-reference.json"],
  ),
);

const bytesOf = (base64: string): Uint8Array => Result.getOrThrow(Base64.decode(base64));

/** The bytes as chunks of `size`, as a request body arrives. */
const upload = (bytes: Uint8Array, size: number) => ({
  size: bytes.length,
  chunks: Stream.fromIterable(
    Arr.makeBy(Math.ceil(bytes.length / size), (index) =>
      bytes.subarray(index * size, (index + 1) * size),
    ),
  ),
});

type Expected = (typeof Case.Type)["output"];

/** The Elixir answer with the two deliberate differences applied. */
const expectedOf = (output: Expected): unknown => {
  if ("raise" in output) {
    return output.raise === "Decimal.Error" ? { error: "invalid_value" } : output;
  }
  if ("ok" in output) {
    const refused = Arr.some(
      output.ok.metrics,
      (metric) =>
        metric.ctr[1] === "inf" ||
        metric.position[1] === "inf" ||
        metric.clicks > Number.MAX_SAFE_INTEGER ||
        metric.impressions > Number.MAX_SAFE_INTEGER,
    );
    return refused ? { error: "invalid_value" } : output;
  }
  return output;
};

const decimalOf = (value: {
  readonly negative: boolean;
  readonly coefficient: bigint;
  readonly exponent: number;
}) => [value.negative ? -1 : 1, `${value.coefficient}`, value.exponent];

describe("parseSearchConsole against SearchConsoleImporter.parse_paths/3", () => {
  it.effect("gives the Elixir answer for every generated export", () =>
    Effect.gen(function* () {
      for (const [index, entry] of reference.entries()) {
        const size = 1 + ((index * 7919) % 97);
        const actual = yield* Effect.match(
          parseSearchConsole({
            property: entry.property,
            ownedHost: "example.com",
            dates: upload(bytesOf(entry.dates), size),
            filters: upload(bytesOf(entry.filters), size),
          }),
          {
            onFailure: (error) => ({ error: error.reason }),
            onSuccess: (result) => ({
              ok: {
                metrics: Arr.map(result.metrics, (metric) => ({
                  date: formatIsoDate(metric.date),
                  clicks: metric.clicks,
                  impressions: metric.impressions,
                  ctr: decimalOf(metric.ctr),
                  position: decimalOf(metric.position),
                })),
                scope: result.scope,
                accepted_rows: result.acceptedRows,
                date_from: result.dateFrom,
                date_to: result.dateTo,
              },
            }),
          },
        );
        expect(actual, `case ${index}`).toStrictEqual(expectedOf(entry.output));
      }
    }),
  );
});
