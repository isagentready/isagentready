/** Port of the crawler log and referral cases of `Isagentready.Outcomes.ImportersTest`. */
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Rec from "effect/Record";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { type CrawlerSnapshot, crawlerLogMaxBytes, parseCrawlerLog } from "../src/CrawlerLog.ts";
import { classifyReferral } from "../src/Registry.ts";

const header = "occurred_at,client_ip,method,host,path,status,user_agent,referer\n";
const encoder = new TextEncoder();

const parse = (text: string, snapshots: ReadonlyArray<CrawlerSnapshot> = [], size?: number) => {
  const bytes = encoder.encode(text);
  return parseCrawlerLog({
    ownedHost: "example.com",
    snapshots,
    log: { size: size ?? bytes.length, chunks: Stream.make(bytes) },
  });
};

const reason = (effect: ReturnType<typeof parse>) =>
  Effect.match(effect, { onFailure: (error) => error.reason, onSuccess: () => "ok" });

describe("parseCrawlerLog", () => {
  it.effect("discards the raw request fields and requires the exact owned host", () =>
    Effect.gen(function* () {
      const row =
        "2026-07-01T10:00:00Z,8.8.8.8,GET,example.com,/page?utm_source=chatgpt.com&secret=yes,200,OAI-SearchBot/1.0,\n";
      const result = yield* parse(header + row);
      // No raw request field reaches a metric, as a key or as a value.
      const stored = Arr.join(
        Arr.flatMap(result.metrics, (metric) => [
          ...Rec.keys(metric),
          ...Arr.map(Rec.values(metric), String),
        ]),
        "|",
      );
      for (const raw of ["8.8.8.8", "OAI-SearchBot/1.0", "/page", "secret", "utm_source"]) {
        expect(stored).not.toContain(raw);
      }
      expect(result.unverifiedRows).toBe(1);
      expect(Arr.some(result.metrics, (m) => m.evidenceKind === "self_declared_utm")).toBe(true);

      const unknown = yield* parse(Str.replace(header + row, "OAI-SearchBot/1.0", "Mozilla/5.0"));
      expect(Arr.some(unknown.metrics, (m) => m.metricKey === "unclassified_requests")).toBe(true);
      expect(Arr.some(unknown.metrics, (m) => m.metricKey === "claimed_crawler_requests")).toBe(
        false,
      );

      expect(
        yield* reason(parse(Str.replace(header + row, "example.com", "evil.example.com"))),
      ).toBe("host_mismatch");
    }),
  );

  it.effect("reads a bounded stream of a HEAD request", () =>
    Effect.gen(function* () {
      const result = yield* parse(
        `${header}2026-07-01T10:00:00Z,8.8.8.8,HEAD,example.com,/,204,unknown,\n`,
      );
      expect([result.acceptedRows, result.unverifiedRows]).toEqual([1, 1]);
    }),
  );

  it.effect("verifies a crawler only with an exact user agent and a bracketed official range", () =>
    Effect.gen(function* () {
      const row =
        "2026-07-01T10:00:00+00:00,20.10.20.30,GET,example.com,/,200,OAI-SearchBot/1.0,\n";
      const snapshot: CrawlerSnapshot = {
        id: "snapshot-1",
        provider: "openai",
        identity: "oai_searchbot",
        providerCreationTime: Date.UTC(2026, 5, 30),
        fetchedAt: Date.UTC(2026, 6, 2),
        cidrs: ["20.10.20.0/24"],
      };
      const verified = yield* parse(header + row, [snapshot]);
      expect(
        Arr.some(
          verified.metrics,
          (metric) =>
            metric.metricKey === "verified_crawler_requests" &&
            metric.evidenceKind === "verified_official_range" &&
            metric.crawlerSourceSnapshotId === snapshot.id,
        ),
      ).toBe(true);
      const spoofed = yield* parse(Str.replace(header + row, "OAI-SearchBot", "NotOAI-SearchBot"), [
        snapshot,
      ]);
      expect(spoofed.metrics[0]?.evidenceKind).toBe("unclassified");
      const historical = yield* parse(Str.replace(header + row, "2026-07-01", "2026-07-03"), [
        snapshot,
      ]);
      expect(historical.metrics[0]?.evidenceKind).toBe("claimed_historical");
    }),
  );

  it.effect("refuses a timestamp without an offset and a source span of 90 days or more", () =>
    Effect.gen(function* () {
      const row = "2026-01-01T10:00:00Z,20.10.20.30,GET,example.com,/,200,unknown,\n";
      expect(yield* reason(parse(Str.replace(header + row, "10:00:00Z", "10:00:00")))).toBe(
        "missing_offset",
      );
      expect(
        yield* reason(parse(Str.replace(header + row + row, "2026-01-01", "2026-04-02"))),
      ).toBe("date_span_too_large");
      expect(
        yield* reason(parse(Str.replace(header + row + row, "2026-01-01", "2026-04-01"))),
      ).toBe("date_span_too_large");
      expect(
        yield* reason(parse(Str.replace(header + row + row, "2026-01-01", "2026-03-31"))),
      ).toBe("ok");
    }),
  );

  it.effect("uses the global address policy of the transport", () =>
    Effect.gen(function* () {
      const row = (ip: string) =>
        `${header}2026-07-01T10:00:00Z,${ip},GET,example.com,/,200,unknown,\n`;
      for (const blocked of [
        "100.64.0.1",
        "192.0.2.1",
        "198.51.100.1",
        "203.0.113.1",
        "2001:db8::1",
        "64:ff9b::c000:0201",
      ]) {
        expect(yield* reason(parse(row(blocked))), blocked).toBe("non_global_ip");
      }
      expect(yield* reason(parse(row("2606:4700:4700::1111")))).toBe("ok");
      expect(yield* reason(parse(row("not-an-ip")))).toBe("einval");
    }),
  );

  it.effect("refuses a declared size over the limit before it reads a line", () =>
    Effect.gen(function* () {
      expect(yield* reason(parse('"', [], crawlerLogMaxBytes + 1))).toBe("file_too_large");
      expect(yield* reason(parse(header))).toBe("empty_file");
    }),
  );

  it.effect("counts requests for each crawler identity and purpose", () =>
    Effect.gen(function* () {
      const result = yield* parse(
        `${header}2026-07-01T10:00:00Z,8.8.8.8,GET,example.com,/,200,ChatGPT-User/1.0,\n` +
          "2026-07-01T11:00:00Z,8.8.8.8,GET,example.com,/,200,OAI-SearchBot/1.0,\n",
      );
      expect(Arr.map(result.metrics, (metric) => [metric.product, metric.value])).toEqual([
        ["user_triggered", 1],
        ["search", 1],
      ]);
    }),
  );
});

describe("classifyReferral", () => {
  it("uses exact domains and labels a UTM source as self declared", () => {
    expect(classifyReferral("https://chatgpt.com/c/abc", null)).toEqual({
      provider: "openai",
      product: "chatgpt",
      evidenceKind: "classified_referral",
      classifierVersion: "2026-08-13",
    });
    expect(classifyReferral(null, "chatgpt.com")).toEqual({
      provider: "openai",
      product: "chatgpt",
      evidenceKind: "self_declared_utm",
      classifierVersion: "2026-08-13",
    });
    expect(classifyReferral("https://notchatgpt.com/", null)).toBeNull();
    expect(classifyReferral(null, "my-chatgpt.com")).toBeNull();
  });
});

it.effect("uses the publication time and valid ranges of the source snapshot", () =>
  Effect.gen(function* () {
    const snapshot: CrawlerSnapshot = {
      id: "official",
      provider: "openai",
      identity: "oai_searchbot",
      providerCreationTime: Date.parse("2026-07-02T00:00:00Z"),
      fetchedAt: Date.parse("2026-07-03T00:00:00Z"),
      cidrs: ["invalid", "invalid/24", "20.10.20.0/24"],
    };
    const row = (date: string) =>
      date + "T00:00:00Z,20.10.20.30,GET,example.com,/,200,OAI-SearchBot/1.0,\n";
    const result = yield* parse(header + row("2026-07-02") + row("2026-07-01"), [snapshot]);
    expect(result).toMatchObject({
      sourceTimezone: "UTC",
      metrics: [
        {
          date: "2026-07-01",
          metricKey: "claimed_crawler_requests",
          crawlerSourceSnapshotId: null,
        },
        {
          date: "2026-07-02",
          metricKey: "verified_crawler_requests",
          crawlerSourceSnapshotId: "official",
        },
      ],
    });
  }),
);
