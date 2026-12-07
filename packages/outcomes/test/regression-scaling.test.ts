/**
 * Regression: the work and the memory of the streamed reader on outside
 * input. A client chooses the chunk size of its body, and a log can span
 * many days. Before the fix, 16-byte chunks of a 2 MB file took 2.9 s to
 * 6.3 s (copying the pending line on each chunk), and a log of 250 000 days
 * grew the heap by about 110 MB (measured in review, 5 and 3 runs).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { parseCrawlerLog } from "../src/CrawlerLog.ts";
import { readCsvStream } from "../src/CsvInput.ts";

const encoder = new TextEncoder();
const header = "occurred_at,client_ip,method,host,path,status,user_agent,referer\n";

const chunksOf = (bytes: Uint8Array, size: number): ReadonlyArray<Uint8Array> =>
  Arr.makeBy(Math.ceil(bytes.length / size), (index) =>
    bytes.subarray(index * size, (index + 1) * size),
  );

describe("regression: the cost of the streamed reader", () => {
  it.effect(
    "reads 2 MB of long lines in 16-byte chunks in linear time",
    () =>
      Effect.gen(function* () {
        const bytes = encoder.encode(Str.repeat(`${Str.repeat("a", 31_999)}\n`, 64));
        const chunks = chunksOf(bytes, 16);
        const timings = yield* Effect.forEach(
          Arr.makeBy(3, () => 0),
          () =>
            Effect.gen(function* () {
              const start = performance.now();
              yield* readCsvStream(
                Stream.fromIterable(chunks),
                {
                  declaredBytes: bytes.length,
                  maxBytes: 3_000_000,
                  maxLineBytes: 32 * 1024,
                  trimBom: false,
                },
                () => "continue",
              );
              return performance.now() - start;
            }),
        );
        expect(Math.min(...timings)).toBeLessThan(1_500);
      }),
    120_000,
  );

  it.effect(
    "keeps the counters small for a log that spans too many days",
    () =>
      Effect.gen(function* () {
        const base = DateTime.makeUnsafe(Date.UTC(1000, 0, 1));
        const rows = Arr.makeBy(249_999, (index) => {
          const day = DateTime.formatIsoDate(DateTime.add(base, { days: index }));
          return `${day}T00:00:00Z,8.8.8.8,GET,a.example,/?utm_source=chatgpt.com,200,x,\n`;
        });
        const bytes = encoder.encode(header + Arr.join(rows, ""));
        const before = process.memoryUsage().heapUsed;
        let peak = before;
        const result = yield* Effect.flip(
          parseCrawlerLog({
            ownedHost: "a.example",
            snapshots: [],
            log: {
              size: bytes.length,
              chunks: Stream.tap(Stream.fromIterable(chunksOf(bytes, 65_536)), () =>
                Effect.sync(() => {
                  peak = Math.max(peak, process.memoryUsage().heapUsed);
                }),
              ),
            },
          }),
        );
        expect(result.reason).toBe("date_span_too_large");
        expect((peak - before) / 1024 / 1024).toBeLessThan(64);
      }),
    120_000,
  );
});
