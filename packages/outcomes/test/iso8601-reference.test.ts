/**
 * Compares the ISO 8601 value parsers of the scanner with `DateTime`,
 * `NaiveDateTime` and `Date.from_iso8601/1`. `test/reference/iso8601.exs`
 * writes the reference.
 */
import {
  formatIsoDate,
  parseIsoDate,
  parseIsoDateTime,
  parseIsoNaiveDateTime,
} from "@isagentready/scanner/iso8601";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Answer = Schema.Struct({
  ok: Schema.optionalKey(Schema.String),
  date: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});

const Case = Schema.Struct({ text: Schema.String, datetime: Answer, naive: Answer, date: Answer });

const texts = import.meta.glob<string>("./fixtures/iso8601-reference.json", {
  query: "?raw",
  import: "default",
  eager: true,
});

const reference = await Effect.runPromise(
  Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Array(Case)))(
    texts["./fixtures/iso8601-reference.json"],
  ),
);

describe("the ISO 8601 value parsers against Elixir", () => {
  it("gives the Elixir answer for every generated text", () => {
    for (const entry of reference) {
      const datetime = parseIsoDateTime(entry.text);
      expect(
        datetime.ok
          ? { ok: `${datetime.instant.micros}`, date: formatIsoDate(datetime.instant.date) }
          : { error: datetime.error },
        `datetime ${entry.text}`,
      ).toStrictEqual(entry.datetime);
      const naive = parseIsoNaiveDateTime(entry.text);
      expect(
        naive.ok ? { ok: `${naive.instant.micros}` } : { error: naive.error },
        `naive ${entry.text}`,
      ).toStrictEqual(entry.naive);
      const date = parseIsoDate(entry.text);
      expect(
        date.ok ? { ok: formatIsoDate(date.date) } : { error: date.error },
        `date ${entry.text}`,
      ).toStrictEqual(entry.date);
    }
  });
});
