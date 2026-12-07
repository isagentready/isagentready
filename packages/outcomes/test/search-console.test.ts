/** Port of the Search Console cases of `Isagentready.Outcomes.ImportersTest`, and the limits of the port. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { parseSearchConsole, searchConsoleMaxBytes } from "../src/SearchConsole.ts";

const texts = import.meta.glob<string>("./fixtures/{Dates,Filters}.csv", {
  query: "?raw",
  import: "default",
  eager: true,
});

const dates = texts["./fixtures/Dates.csv"] ?? "";
const filters = texts["./fixtures/Filters.csv"] ?? "";
const encoder = new TextEncoder();

const upload = (text: string, size = encoder.encode(text).length) => ({
  size,
  chunks: Stream.make(encoder.encode(text)),
});

const parse = (datesText: string, filtersText: string, property = "example.com") =>
  parseSearchConsole({
    property,
    ownedHost: "example.com",
    dates: upload(datesText),
    filters: upload(filtersText),
  });

const reason = (effect: ReturnType<typeof parse>) =>
  Effect.match(effect, { onFailure: (error) => error.reason, onSuccess: () => "ok" });

describe("parseSearchConsole", () => {
  it.effect("parses only bounded daily Search Console exports with explicit scope", () =>
    Effect.gen(function* () {
      const result = yield* parse(dates, filters);
      expect(result.sourceTimezone).toBe("America/Los_Angeles");
      expect(result.provenance).toBe("owner_uploaded_search_console_csv");
      expect(result.scope).toEqual({ search_type: "Web" });
      expect(
        Arr.map(result.metrics, (metric) => [
          metric.clicks,
          metric.impressions,
          metric.ctr.value,
          `${metric.position.coefficient}e${metric.position.exponent}`,
        ]),
      ).toEqual([
        [2, 10, 20, "350e-2"],
        [0, 4, 0, "5e0"],
      ]);
      expect([result.dateFrom, result.dateTo, result.acceptedRows]).toEqual([
        "2026-07-01",
        "2026-07-02",
        2,
      ]);
    }),
  );

  it.effect("stops at the row limit before it reads a trailing invalid row", () =>
    Effect.gen(function* () {
      const rows = Arr.join(
        Arr.makeBy(2_001, (offset) => {
          const day = DateTime.formatIsoDate(DateTime.makeUnsafe(Date.UTC(2020, 0, 1 + offset)));
          return `${day},0,0,0%,0\n`;
        }),
        "",
      );
      const text = `Date,Clicks,Impressions,CTR,Position\n${rows}\u0000`;
      expect(yield* reason(parse(text, filters))).toBe("too_many_rows");
    }),
  );

  it.effect("rejects query filters, duplicate dates and the wrong property", () =>
    Effect.gen(function* () {
      expect(yield* reason(parse(dates, "Filter,Value\nQuery,secret\n"))).toBe(
        "query_filter_not_allowed",
      );
      expect(yield* reason(parse(`${dates}2026-07-01,1,1,100%,1\n`, filters))).toBe(
        "duplicate_date",
      );
      expect(yield* reason(parse(dates, filters, "other.example.com"))).toBe("property_mismatch");
    }),
  );

  it.effect("enforces the inclusive source date limit", () =>
    Effect.gen(function* () {
      const header = "Date,Clicks,Impressions,CTR,Position\n";
      expect(
        yield* reason(parse(`${header}2025-01-01,0,0,0%,0\n2026-07-05,0,0,0%,0\n`, filters)),
      ).toBe("date_span_too_large");
      expect(
        yield* reason(parse(`${header}2025-01-01,0,0,0%,0\n2026-07-04,0,0,0%,0\n`, filters)),
      ).toBe("ok");
    }),
  );

  it.effect("refuses a declared size over the limit before it reads a line", () =>
    Effect.gen(function* () {
      const refused = parseSearchConsole({
        property: "example.com",
        ownedHost: "example.com",
        dates: upload('not csv "', searchConsoleMaxBytes + 1),
        filters: upload(filters),
      });
      expect(
        yield* Effect.match(refused, { onFailure: (e) => e.reason, onSuccess: () => "ok" }),
      ).toBe("file_too_large");
      expect(yield* reason(parse("Date,Clicks,Impressions,CTR,Position\n", filters))).toBe(
        "empty_file",
      );
    }),
  );

  // Deliberate differences: Elixir raised for a NaN and stored an infinite
  // value or a count above 2^53. D1 cannot store them exactly.
  it.effect("refuses a NaN, an infinite value and a count above 2^53", () =>
    Effect.gen(function* () {
      const header = "Date,Clicks,Impressions,CTR,Position\n";
      for (const row of [
        "2026-07-01,1,1,NaN,1",
        "2026-07-01,1,1,1%,inf",
        "2026-07-01,1,1,1%,Infinity",
        "2026-07-01,9007199254740993,1,1%,1",
      ]) {
        expect(yield* reason(parse(`${header}${row}\n`, filters)), row).toBe("invalid_value");
      }
    }),
  );
});
