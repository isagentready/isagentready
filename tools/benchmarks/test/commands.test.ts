/**
 * The commands through the D1 HTTP client, against a fake of the D1 query
 * API on SQLite with every migration of `packages/db`. The fake answers as
 * the API does: `{ success, errors, result: [{ results }] }`, a BLOB as an
 * array of numbers, and a batch in one transaction.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Rec from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { migrations } from "../../../packages/db/test/support/migrations.ts";
import { runCommand } from "../src/Commands.ts";
import { d1HttpLayer } from "../src/D1Http.ts";

const Query = Schema.Struct({
  sql: Schema.String,
  params: Schema.optionalKey(Schema.Array(Schema.Unknown)),
});

const Body = Schema.Union([Query, Schema.Struct({ batch: Schema.Array(Query) })]);

const decodeBody = Schema.decodeUnknownEffect(Schema.fromJsonString(Body));

const toInput = (value: unknown): SQLInputValue => {
  if (Arr.isArray(value)) {
    return Uint8Array.from(Arr.filter(value, (item): item is number => typeof item === "number"));
  }
  return value === null || typeof value === "string" || typeof value === "number" ? value : null;
};

/** A BLOB leaves the API as an array of numbers. */
const toJson = (row: Record<string, unknown>): Record<string, unknown> =>
  Rec.map(row, (value) => (value instanceof Uint8Array ? Array.from(value) : value));

const makeFakeApi = (requests: Array<string>): Layer.Layer<HttpClient.HttpClient> => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const migration of migrations) {
    db.exec(migration.sql);
  }
  const run = (query: typeof Query.Type) =>
    db.prepare(query.sql).all(...Arr.map(query.params ?? [], toInput));
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      requests.push(request.url);
      const text =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      const execute = Effect.flatMap(Effect.orDie(decodeBody(text)), (body) => {
        const queries = "batch" in body ? body.batch : [body];
        return Effect.try({
          try: () => {
            db.exec("BEGIN");
            const result = Arr.map(queries, (query) => ({
              results: Arr.map(run(query), toJson),
              success: true,
            }));
            db.exec("COMMIT");
            return result;
          },
          catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
        });
      });
      return Effect.match(execute, {
        onFailure: (message) => {
          db.exec("ROLLBACK");
          return HttpClientResponse.fromWeb(
            request,
            Response.json({ success: false, errors: [{ message }], result: null }, { status: 400 }),
          );
        },
        onSuccess: (result) =>
          HttpClientResponse.fromWeb(request, Response.json({ success: true, errors: [], result })),
      });
    }),
  );
};

const layerFor = (requests: Array<string>) => {
  const database = d1HttpLayer({
    accountId: "account",
    databaseId: "database",
    apiToken: Redacted.make("token"),
  }).pipe(Layer.provide(makeFakeApi(requests)));
  return Benchmarks.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(database, SecureRandom.layerWebCrypto)),
  );
};

const lineOf = <R>(effect: Effect.Effect<string, { readonly message: string }, R>) =>
  Effect.match(effect, { onFailure: (error) => error.message, onSuccess: (line) => line });

describe("the benchmark commands through the D1 HTTP API", () => {
  it.effect("creates a wave from a locked cohort and refuses a publish without --confirm", () => {
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const benchmarks = yield* Benchmarks;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO websites (id, url, domain, inserted_at, updated_at)
        VALUES ('w1', 'https://a.example', 'a.example', 0, 0)`;
      yield* benchmarks.createCohort({
        version: "2026-q4",
        selectionCutoff: 0,
        cohortSeed: "seed",
        selectionAlgorithmVersion: "sha256-domain-seed-v1",
        definition: {},
        frameCounts: {},
        limitations: [],
        entries: [
          {
            websiteId: "w1",
            frozenDomain: "a.example",
            frozenIndustry: "news",
            selectionHash: "h",
          },
        ],
      });
      const args = [
        "create",
        "--version",
        "2026-q4-r1",
        "--cohort",
        "2026-q4",
        "--methodology",
        "2026-10-30",
        "--rescan-at",
        "2027-01-01T00:00:00Z",
      ];
      expect(yield* lineOf(runCommand(args))).toBe("Created benchmark report 2026-q4-r1");
      expect(yield* lineOf(runCommand(args))).toMatch(/^benchmark creation failed: /u);
      expect(yield* lineOf(runCommand(["publish", "--version", "2026-q4-r1"]))).toBe(
        "benchmark publication failed: confirmation_required",
      );
      expect(yield* lineOf(runCommand(["publish", "--version", "2026-q4-r1", "--confirm"]))).toBe(
        "benchmark publication failed: report_not_ready",
      );
      expect(yield* lineOf(runCommand(["create", "--version"]))).toBe(
        "benchmark creation failed: invalid_options",
      );
      expect(yield* lineOf(runCommand(["drop"]))).toMatch(/^usage: /u);
      const report = Option.getOrThrow(yield* benchmarks.getReportByVersion("2026-q4-r1"));
      const observations = yield* benchmarks.observations(report.id);
      expect(Arr.map(observations, (row) => row.status)).toEqual(["pending"]);
      expect(requests[0]).toBe(
        "https://api.cloudflare.com/client/v4/accounts/account/d1/database/database/query",
      );
    }).pipe(Effect.provide(layerFor(requests)));
  });

  it.effect("returns a BLOB as bytes and rolls a failed batch back", () => {
    const requests: Array<string> = [];
    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{
        readonly value: Uint8Array;
      }>`SELECT ${new Uint8Array([1, 2, 255])} AS value`;
      expect(rows[0]?.value).toEqual(new Uint8Array([1, 2, 255]));
      const benchmarks = yield* Benchmarks;
      const failed = yield* Effect.flip(
        benchmarks.createCohort({
          version: "bad",
          selectionCutoff: 0,
          cohortSeed: "seed",
          selectionAlgorithmVersion: "v",
          definition: {},
          frameCounts: {},
          limitations: [],
          entries: [
            {
              websiteId: "missing-website",
              frozenDomain: "a.example",
              frozenIndustry: "news",
              selectionHash: "h",
            },
          ],
        }),
      );
      expect(failed._tag).toBe("@isagentready/db/DatabaseError");
      const cohorts = yield* sql`SELECT id FROM benchmark_cohorts`;
      expect(cohorts).toEqual([]);
    }).pipe(Effect.provide(layerFor(requests)));
  });
});
