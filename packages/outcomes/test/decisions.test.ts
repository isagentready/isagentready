/**
 * The decisions that the mutation sample found untested: limits at their
 * boundary, the selection of a source snapshot, and the branches of a source
 * payload. Each case states the Elixir rule it checks.
 */
import { Outcomes } from "@isagentready/db/Outcomes";
import { Scanning } from "@isagentready/db/Scanning";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import { monitoredSite, website } from "../../db/test/support/fixtures.ts";
import { withDatabase } from "../../db/test/support/layers.ts";
import { type CrawlerSnapshot, parseCrawlerLog } from "../src/CrawlerLog.ts";
import { readCsvStream } from "../src/CsvInput.ts";
import { compareWith, parseDecimal } from "../src/Decimal.ts";
import { packEnvelope, unpackEnvelope } from "../src/Envelope.ts";
import {
  createIntervention,
  deleteIntervention,
  importSearchConsole,
  OutcomeNotFound,
} from "../src/Imports.ts";
import { crawlerIdentities } from "../src/Registry.ts";
import { searchConsoleMaxBytes } from "../src/SearchConsole.ts";
import { parseSource, SourceRefused, sourceSetOverlaps } from "../src/Sources.ts";

const encoder = new TextEncoder();

describe("parseDecimal", () => {
  it("allows 34 significant digits and an exponent of 6 144, and no more", () => {
    expect(parseDecimal(`0000${Str.repeat("9", 34)}`)?.kind).toBe("finite");
    expect(parseDecimal(Str.repeat("9", 35))).toBeNull();
    expect(parseDecimal("1e6144")?.kind).toBe("finite");
    expect(parseDecimal("1e6145")).toBeNull();
    expect(parseDecimal("1e-6144")?.kind).toBe("finite");
    expect(parseDecimal("1.0e-6144")).toBeNull();
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal(".")).toBeNull();
    expect(parseDecimal("-")).toBeNull();
  });

  it("reads the special forms by their byte counts", () => {
    expect(parseDecimal("INFINITY")).toEqual({ kind: "infinity", negative: false });
    expect(parseDecimal("-Inf")).toEqual({ kind: "infinity", negative: true });
    expect(parseDecimal("NaN")).toEqual({ kind: "nan" });
    expect(parseDecimal("in")).toBeNull();
    expect(parseDecimal("infx")).toBeNull();
    expect(parseDecimal("infinityx")).toBeNull();
    expect(parseDecimal("nanx")).toBeNull();
  });

  it("compares exactly with an integer", () => {
    const value = parseDecimal("100.0000000000000000000000000001");
    expect(value?.kind === "finite" ? compareWith(value, 100) : null).toBe(1);
    const zero = parseDecimal("-0.00");
    expect(zero?.kind === "finite" ? compareWith(zero, 0) : null).toBe(0);
  });
});

describe("the size limits", () => {
  it("accepts an envelope part of exactly the export limit", () => {
    const max = new Uint8Array(searchConsoleMaxBytes).fill(97);
    expect(unpackEnvelope(packEnvelope(max, encoder.encode("x")))).not.toBeNull();
    expect(unpackEnvelope(packEnvelope(max, max))).not.toBeNull();
    expect(unpackEnvelope(encoder.encode("IARSC1"))).toBeNull();
  });

  it.effect("counts the bytes and keeps a partial line under the line limit", () =>
    Effect.gen(function* () {
      const rows: Array<ReadonlyArray<string>> = [];
      const onRow = (row: ReadonlyArray<string>) => {
        rows.push(row);
        return "continue" as const;
      };
      const read = (chunks: ReadonlyArray<Uint8Array>, maxBytes: number, trimBom: boolean) =>
        readCsvStream(
          Stream.fromIterable(chunks),
          {
            declaredBytes: Arr.reduce(chunks, 0, (sum, chunk) => sum + chunk.length),
            maxBytes,
            maxLineBytes: 8,
            trimBom,
          },
          onRow,
        );
      const bomRow = [
        Uint8Array.of(0xef),
        Uint8Array.of(0xbb),
        Uint8Array.of(0xbf),
        encoder.encode("a\n"),
      ];
      expect(yield* read(bomRow, 5, true)).toEqual({ kind: "end" });
      expect(rows).toEqual([["a"]]);
      expect(yield* read(bomRow, 4, true)).toEqual({ kind: "failed", reason: "file_too_large" });
      expect(yield* read([encoder.encode("123456789")], 100, false)).toEqual({
        kind: "failed",
        reason: "line_too_long",
      });
      expect(yield* read([encoder.encode("1234567\n")], 100, false)).toEqual({ kind: "end" });
      expect(yield* read([Uint8Array.of(0xef, 0xbb, 0x41, 0x0a)], 100, true)).toEqual({
        kind: "failed",
        reason: "invalid_encoding",
      });
    }),
  );
});

describe("parseSource branches", () => {
  const [google, bing] = crawlerIdentities;
  const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.match(effect, {
      onFailure: (error) => (Schema.is(SourceRefused)(error) ? error.reason : "other"),
      onSuccess: () => "ok",
    });
  const parse = (text: string) =>
    google === undefined
      ? Effect.succeed("no entry")
      : reasonOf(parseSource(google, encoder.encode(text), 0));

  it.effect("checks the entry, the JSON, the creation time and the prefixes in order", () =>
    Effect.gen(function* () {
      if (google === undefined) return;
      expect(
        yield* reasonOf(
          parseSource({ ...google, url: "https://example.com/" }, encoder.encode("{}"), 0),
        ),
      ).toBe("unknown_source");
      expect(yield* parse("{")).toBe("invalid_json");
      expect(yield* parse("[]")).toBe("missing_creation_time");
      expect(
        yield* parse(
          '{"creation_time":"2026-07-01T00:00:00Z","prefixes":[{"ipv4Prefix":"8.8.8.0/24"}]}',
        ),
      ).toBe("ok");
      expect(yield* parse('{"creationTime":7,"prefixes":[]}')).toBe("invalid_creation_time");
      expect(yield* parse('{"creationTime":"x","prefixes":[]}')).toBe("invalid_creation_time");
      expect(yield* parse('{"creationTime":"2026-07-01T00:00:00Z","prefixes":{}}')).toBe(
        "invalid_source_schema",
      );
      expect(yield* parse('{"creationTime":"2026-07-01T00:00:00Z","prefixes":[]}')).toBe(
        "empty_cidrs",
      );
      expect(
        yield* parse('{"creationTime":"2026-07-01T00:00:00Z","prefixes":["8.8.8.0/24"]}'),
      ).toBe("invalid_cidr");
    }),
  );

  it.effect("accepts a full-length prefix and refuses a range that ends in reserved space", () =>
    Effect.gen(function* () {
      const prefix = (cidr: string) =>
        parse(`{"creationTime":"2026-07-01T00:00:00Z","prefixes":[{"ipv6Prefix":"${cidr}"}]}`);
      expect(yield* prefix("8.8.8.8/32")).toBe("ok");
      expect(yield* prefix("2606:4700::1/128")).toBe("ok");
      expect(yield* prefix("8.8.8.8/-1")).toBe("invalid_cidr");
      expect(yield* prefix("100.0.0.0/9")).toBe("invalid_cidr");
      expect(yield* prefix("100.0.0.0/10")).toBe("ok");
    }),
  );

  it.effect("finds an overlap only across identities of one family", () =>
    Effect.gen(function* () {
      if (google === undefined || bing === undefined) return;
      const source = (entry: typeof google, cidr: string) =>
        parseSource(
          entry,
          encoder.encode(
            `{"creationTime":"2026-07-01T00:00:00Z","prefixes":[{"ipv4Prefix":"${cidr}"}]}`,
          ),
          0,
        );
      const wide = yield* source(google, "8.0.0.0/8");
      expect(sourceSetOverlaps([wide, yield* source(bing, "8.8.8.0/24")])).toBe(true);
      expect(sourceSetOverlaps([wide, yield* source(bing, "9.0.0.0/8")])).toBe(false);
      expect(sourceSetOverlaps([wide, yield* source(bing, "2606:4700::/32")])).toBe(false);
      expect(sourceSetOverlaps([wide, yield* source(google, "8.8.8.0/24")])).toBe(false);
    }),
  );
});

describe("the crawler log decisions", () => {
  const header = "occurred_at,client_ip,method,host,path,status,user_agent,referer\n";
  const parse = (rows: string, snapshots: ReadonlyArray<CrawlerSnapshot> = []) => {
    const bytes = encoder.encode(header + rows);
    return parseCrawlerLog({
      ownedHost: "example.com",
      snapshots,
      log: { size: bytes.length, chunks: Stream.make(bytes) },
    });
  };
  const snapshot = (id: string, creation: number, fetched: number): CrawlerSnapshot => ({
    id,
    provider: "openai",
    identity: "oai_searchbot",
    providerCreationTime: creation,
    fetchedAt: fetched,
    cidrs: ["20.10.20.0/24"],
  });
  const fetched = Date.UTC(2026, 6, 2);

  it.effect(
    "verifies up to the microsecond of the fetch, and picks the earliest fetched snapshot",
    () =>
      Effect.gen(function* () {
        const row = (time: string) =>
          `${time},20.10.20.30,GET,example.com,/,200,OAI-SearchBot/1.0,\n`;
        const at = (time: string, snapshots: ReadonlyArray<CrawlerSnapshot>) =>
          Effect.map(
            parse(row(time), snapshots),
            (result) => result.metrics[0]?.crawlerSourceSnapshotId ?? null,
          );
        const one = [snapshot("s1", 0, fetched)];
        expect(yield* at("2026-07-02T00:00:00.000000Z", one)).toBe("s1");
        expect(yield* at("2026-07-02T00:00:00.000001Z", one)).toBeNull();
        expect(yield* at("1970-01-01T00:00:00Z", one)).toBe("s1");
        const two = [snapshot("late", 0, fetched + 1), snapshot("early", 0, fetched)];
        expect(yield* at("2026-07-01T00:00:00Z", two)).toBe("early");
        const tie = [snapshot("old", 0, fetched), snapshot("new", 1, fetched)];
        expect(yield* at("2026-07-01T00:00:00Z", tie)).toBe("new");
        const other = [{ ...snapshot("google", 0, fetched), provider: "google" }];
        expect(yield* at("2026-07-01T00:00:00Z", other)).toBeNull();
      }),
  );

  it.effect("decodes the UTM source of the query as a form", () =>
    Effect.gen(function* () {
      const kind = (path: string) =>
        Effect.map(
          parse(`2026-07-01T10:00:00Z,8.8.8.8,GET,example.com,${path},200,x,\n`),
          (result) =>
            Arr.map(
              Arr.filter(result.metrics, (m) => m.metricKey === "ai_referrals"),
              (m) => m.evidenceKind,
            ),
        );
      expect(yield* kind("/p?utm_source=chatgpt%2ecom")).toEqual(["self_declared_utm"]);
      expect(yield* kind("/p?utm_source=chatgpt%2Ecom")).toEqual(["self_declared_utm"]);
      expect(yield* kind("/p?utm_source=chatgpt%2gcom")).toEqual([]);
      expect(yield* kind("/p?utm_source=chatgpt.com%")).toEqual([]);
      expect(yield* kind("/p?utm+source=chatgpt.com")).toEqual([]);
      expect(yield* kind("/p?utm_source=chatgpt.com&utm_source=x")).toEqual([]);
      expect(yield* kind("/p")).toEqual([]);
    }),
  );

  it.effect("allows a user agent of 1 024 bytes and a referer of 2 048 bytes", () =>
    Effect.gen(function* () {
      const reason = (agent: string, referer: string) =>
        Effect.match(
          parse(`2026-07-01T10:00:00Z,8.8.8.8,GET,example.com,/,200,${agent},${referer}\n`),
          {
            onFailure: (error) => error.reason,
            onSuccess: () => "ok",
          },
        );
      expect(yield* reason(Str.repeat("a", 1024), Str.repeat("b", 2048))).toBe("ok");
      expect(yield* reason(Str.repeat("a", 1025), "")).toBe("user_agent_too_long");
      expect(yield* reason("a", Str.repeat("b", 2049))).toBe("referer_too_long");
    }),
  );
});

describe("the owner actions", () => {
  const layer = withDatabase(Layer.merge(Outcomes.layer, Scanning.layer));
  const requestId = "0b9b6c3e-8f0a-4a52-9d55-6a1d3e7f2c10";

  it.effect("stores the SHA-256 of each file with its 8-byte size before it", () =>
    Effect.gen(function* () {
      const site = yield* monitoredSite((yield* website("a.example")).id);
      const dates = encoder.encode(
        "Date,Clicks,Impressions,CTR,Position\n2026-07-01,2,10,20%,3.5\n",
      );
      const filters = encoder.encode("Filter,Value\nSearch type,Web\n");
      yield* importSearchConsole({
        siteId: site,
        requestId,
        property: "a.example",
        envelope: packEnvelope(dates, filters),
      });
      const sized = (bytes: Uint8Array) => {
        const out = new Uint8Array(8 + bytes.length);
        out[7] = bytes.length;
        out.set(bytes, 8);
        return out;
      };
      const all = new Uint8Array([...sized(dates), ...sized(filters)]);
      const expected = Hex.encode(
        new Uint8Array(yield* Effect.promise(() => crypto.subtle.digest("SHA-256", all))),
      );
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{
        readonly content_sha256: Uint8Array;
      }>`SELECT content_sha256 FROM outcome_import_batches`;
      expect(Hex.encode(rows[0]?.content_sha256 ?? new Uint8Array())).toBe(expected);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "accepts a title of 120 characters and refuses an intervention id that is not a UUID",
    () =>
      Effect.gen(function* () {
        const site = yield* monitoredSite((yield* website("a.example")).id);
        const created = yield* createIntervention(site, {
          requestId,
          occurredAt: 1,
          kind: "other",
          title: Str.repeat("é", 120),
          relatedScanId: null,
        });
        expect(created.title).toHaveLength(120);
        const missing = yield* Effect.flip(deleteIntervention(site, "not-a-uuid"));
        expect(Schema.is(OutcomeNotFound)(missing)).toBe(true);
      }).pipe(Effect.provide(layer)),
  );
});
