import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Test from "@alchemy.run/test/Vitest";
import { expect } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { RelayApi, type RelayStatement, type RelayValue } from "./d1/RelayApi.ts";
import { RelayStack } from "./d1/RelayStack.ts";

/**
 * The D1 batch rules that the data model depends on
 * (docs/architecture/d1-data-model.md). Each statement list runs as one
 * `env.DB.batch()` call on a local D1 binding.
 */
const { test, beforeAll, afterAll, deploy, destroy } = Test.make({
  providers: Cloudflare.providers(),
  dev: true,
});

const stack = beforeAll(deploy(RelayStack));
afterAll(destroy(RelayStack));

// Copies of `MAX_IMPORT_METRICS` (packages/db/src/Outcomes.ts) and
// `MAX_JSON_CHUNK_BYTES` (packages/db/src/Sql.ts). The stack lane does not
// import product packages.
const MAX_IMPORT_METRICS = 50_000;
const MAX_JSON_CHUNK_BYTES = 1_000_000;

const statement = (sql: string, ...params: ReadonlyArray<RelayValue>): RelayStatement => ({
  sql,
  params,
});

const relay = Effect.gen(function* () {
  const { relayUrl } = yield* stack;
  const client = yield* HttpApiClient.make(RelayApi, { baseUrl: relayUrl });
  const batch = (...statements: ReadonlyArray<RelayStatement>) =>
    Effect.map(client.relay.batch({ payload: { statements } }), (response) => response.results);
  const failure = (...statements: ReadonlyArray<RelayStatement>) =>
    Effect.flip(client.relay.batch({ payload: { statements } }));
  const count = (table: string) =>
    Effect.map(batch(statement(`SELECT count(*) AS n FROM ${table}`)), (results) =>
      Number(results[0]?.rows[0]?.["n"]),
    );
  return { batch, failure, count };
});

test(
  "changes() in a statement reads the row count of the statement before it",
  Effect.gen(function* () {
    const { batch } = yield* relay;
    yield* batch(
      statement("DROP TABLE IF EXISTS usage"),
      statement("DROP TABLE IF EXISTS runs"),
      statement("CREATE TABLE usage (date TEXT PRIMARY KEY, used INTEGER NOT NULL) STRICT"),
      statement("CREATE TABLE runs (id TEXT PRIMARY KEY) STRICT"),
    );
    const consume = (units: number, run: string) =>
      batch(
        statement(
          "INSERT INTO usage (date, used) VALUES ('d', ?1) ON CONFLICT (date) DO UPDATE SET used = used + excluded.used WHERE used + excluded.used <= 10",
          units,
        ),
        statement("INSERT INTO runs (id) SELECT ?1 WHERE changes() = 1", run),
      );
    const first = yield* consume(8, "a");
    const second = yield* consume(3, "b");
    const third = yield* consume(2, "c");
    const changes = Arr.map(
      [first, second, third],
      Arr.map((result) => result.changes),
    );
    expect(changes).toEqual([
      [1, 1],
      [0, 0],
      [1, 1],
    ]);
    const [runs, usage] = yield* batch(
      statement("SELECT group_concat(id) AS ids FROM (SELECT id FROM runs ORDER BY id)"),
      statement("SELECT used FROM usage"),
    );
    expect(runs?.rows[0]?.["ids"]).toBe("a,c");
    expect(usage?.rows[0]?.["used"]).toBe(10);
  }),
);

test(
  "a trigger abort rolls back every statement of the batch",
  Effect.gen(function* () {
    const { batch, failure, count } = yield* relay;
    yield* batch(
      statement("DROP TABLE IF EXISTS locked"),
      statement("DROP TABLE IF EXISTS log"),
      statement("CREATE TABLE locked (id INTEGER PRIMARY KEY, v TEXT) STRICT"),
      statement("CREATE TABLE log (id INTEGER PRIMARY KEY, v TEXT) STRICT"),
      statement(
        "CREATE TRIGGER locked_no_update BEFORE UPDATE ON locked BEGIN SELECT RAISE(ABORT, 'immutable'); END",
      ),
      statement("INSERT INTO locked (id, v) VALUES (1, 'x')"),
    );
    const error = yield* failure(
      statement("INSERT INTO log (v) VALUES ('before abort')"),
      statement("UPDATE locked SET v = 'y' WHERE id = 1"),
    );
    expect(error.message).toMatch(/immutable/);
    expect(yield* count("log")).toBe(0);
  }),
);

test(
  "a failed batch assertion rolls back the batch",
  Effect.gen(function* () {
    const { batch, failure, count } = yield* relay;
    yield* batch(
      statement("DROP TABLE IF EXISTS batch_assertions"),
      statement("DROP TABLE IF EXISTS target"),
      statement("DROP TABLE IF EXISTS log"),
      statement(
        "CREATE TABLE batch_assertions (id INTEGER PRIMARY KEY CHECK (id = 1), ok INTEGER NOT NULL CONSTRAINT batch_assertion_failed CHECK (ok = 1)) STRICT",
      ),
      statement("INSERT INTO batch_assertions (id, ok) VALUES (1, 1)"),
      statement("CREATE TABLE target (id INTEGER PRIMARY KEY, v TEXT) STRICT"),
      statement("CREATE TABLE log (id INTEGER PRIMARY KEY, v TEXT) STRICT"),
      statement("INSERT INTO target (id, v) VALUES (1, 'current')"),
    );
    // A compare-and-set that lost the race changes no row. The assertion then
    // fails, and the insert before it rolls back.
    const error = yield* failure(
      statement("INSERT INTO log (v) VALUES ('before assertion')"),
      statement("UPDATE target SET v = 'next' WHERE id = 1 AND v = 'stale'"),
      statement("UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1"),
    );
    expect(error.message).toMatch(/batch_assertion_failed/);
    expect(yield* count("log")).toBe(0);

    // The same batch with the current value passes.
    yield* batch(
      statement("INSERT INTO log (v) VALUES ('before assertion')"),
      statement("UPDATE target SET v = 'next' WHERE id = 1 AND v = 'current'"),
      statement("UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1"),
    );
    expect(yield* count("log")).toBe(1);
  }),
);

test(
  "one JSON parameter carries 300 rows through json_each",
  Effect.gen(function* () {
    const { batch, count } = yield* relay;
    const rows = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(
      Arr.makeBy(300, (i) => ({ id: `cp${i}` })),
    );
    yield* batch(
      statement("DROP TABLE IF EXISTS checkpoints"),
      statement("CREATE TABLE checkpoints (id TEXT PRIMARY KEY) STRICT"),
      statement(
        "INSERT INTO checkpoints (id) SELECT j.value ->> 'id' FROM json_each(?1) AS j",
        rows,
      ),
    );
    expect(yield* count("checkpoints")).toBe(300);
  }),
);

test(
  "a statement accepts 100 bound parameters and rejects 101",
  Effect.gen(function* () {
    const { batch, failure } = yield* relay;
    const inList = (size: number) =>
      statement(
        `SELECT count(*) AS n FROM (SELECT 1) WHERE 1 IN (${Arr.join(Arr.replicate("?", size), ",")})`,
        ...Arr.makeBy(size, (i) => i + 1),
      );
    const [accepted] = yield* batch(inList(100));
    expect(accepted?.rows[0]?.["n"]).toBe(1);
    const error = yield* failure(inList(101));
    expect(error.message).toMatch(/too many SQL variables/);
  }),
);

test(
  "a blob parameter keeps its bytes",
  Effect.gen(function* () {
    const { batch } = yield* relay;
    const [result] = yield* batch(statement("SELECT ?1 AS b, length(?1) AS n", { blob: "00ff10" }));
    expect(result?.rows[0]).toEqual({ b: { blob: "00ff10" }, n: 3 });
  }),
);

test(
  "D1 runs the SQL features that the data layer uses",
  Effect.gen(function* () {
    const { batch } = yield* relay;
    const rows = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))([
      { id: "a", v: 1, h: "00ff" },
      { id: "b", v: 2, h: "10" },
    ]);
    const results = yield* batch(
      statement("DROP TABLE IF EXISTS features"),
      statement(
        "CREATE TABLE features (id TEXT PRIMARY KEY, v INTEGER NOT NULL, h BLOB, n INTEGER) STRICT",
      ),
      // INSERT ... SELECT from json_each with ->> and unhex(), and RETURNING.
      statement(
        "INSERT INTO features (id, v, h) SELECT j.value ->> 'id', j.value ->> 'v', unhex(j.value ->> 'h') FROM json_each(?1) AS j RETURNING id",
        rows,
      ),
      // changes() inside a CASE of INSERT ... SELECT reads the statement before.
      statement(
        "INSERT INTO features (id, v, n) SELECT 'c', 3, CASE WHEN changes() = 2 THEN 1 ELSE 0 END",
      ),
      // UPDATE ... FROM json_each.
      statement(
        "UPDATE features SET v = features.v * 10 FROM json_each(?1) AS j WHERE features.id = j.value ->> 'id'",
        rows,
      ),
      // A conditional upsert changes nothing when its WHERE fails.
      statement(
        "INSERT INTO features (id, v) VALUES ('a', 99) ON CONFLICT (id) DO UPDATE SET v = excluded.v WHERE features.v > 1000",
      ),
      // A window function.
      statement(
        "SELECT id, v, n, hex(h) AS h, row_number() OVER (ORDER BY v DESC) AS rank FROM features ORDER BY id",
      ),
    );
    expect(results[2]?.rows).toEqual([{ id: "a" }, { id: "b" }]);
    expect(results[5]?.changes).toBe(0);
    expect(results[6]?.rows).toEqual([
      { id: "a", v: 10, n: null, h: "00FF", rank: 2 },
      { id: "b", v: 20, n: null, h: "10", rank: 1 },
      { id: "c", v: 3, n: 1, h: "", rank: 3 },
    ]);
  }),
);

test(
  "one batch writes an outcome import of the largest size",
  Effect.gen(function* () {
    const { batch, count } = yield* relay;
    // The metric table and the insert of `Outcomes.persistImport`, without the
    // foreign keys. The chunks follow `jsonChunks`.
    yield* batch(
      statement("DROP TABLE IF EXISTS outcome_daily_metrics"),
      statement(
        "CREATE TABLE outcome_daily_metrics (id TEXT PRIMARY KEY NOT NULL, import_batch_id TEXT NOT NULL, date TEXT NOT NULL CHECK (date = date(date)), metric_key TEXT NOT NULL, provider TEXT, product TEXT, classifier_version TEXT, crawler_source_snapshot_id TEXT, evidence_kind TEXT NOT NULL, status_class INTEGER CHECK (status_class IS NULL OR status_class BETWEEN 1 AND 5), value_decimal REAL, value_integer INTEGER, inserted_at INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT",
      ),
      statement(
        "CREATE UNIQUE INDEX outcome_daily_metrics_full_dimension_index ON outcome_daily_metrics (import_batch_id, date, metric_key, ifnull(provider, ''), ifnull(product, ''), ifnull(classifier_version, ''), ifnull(crawler_source_snapshot_id, ''), evidence_kind, ifnull(status_class, 0))",
      ),
    );
    const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
    const metric = (i: number) => ({
      id: `00000000-0000-4000-8000-${Str.padStart(12, "0")(String(i))}`,
      date: `2026-${Str.padStart(2, "0")(String(1 + (i % 12)))}-01`,
      metric_key: "verified_crawler_requests",
      provider: "openai",
      product: null,
      classifier_version: null,
      crawler_source_snapshot_id: `snapshot-${i}`,
      evidence_kind: "verified_official_range",
      status_class: 1 + (i % 5),
      value_integer: i,
      value_decimal: null,
    });
    // 2 500 metrics of this shape fill about 0.6 MB of the 1 MB chunk limit.
    const chunks = yield* Effect.forEach(
      Arr.chunksOf(Arr.makeBy(MAX_IMPORT_METRICS, metric), 2_500),
      (rows) => encode(rows),
    );
    expect(Arr.every(chunks, (chunk) => chunk.length < MAX_JSON_CHUNK_BYTES)).toBe(true);
    yield* batch(
      ...Arr.map(chunks, (chunk) =>
        statement(
          "INSERT INTO outcome_daily_metrics (id, import_batch_id, date, metric_key, provider, product, classifier_version, crawler_source_snapshot_id, evidence_kind, status_class, value_integer, value_decimal, inserted_at, updated_at) SELECT j.value ->> 'id', 'batch', j.value ->> 'date', j.value ->> 'metric_key', j.value ->> 'provider', j.value ->> 'product', j.value ->> 'classifier_version', j.value ->> 'crawler_source_snapshot_id', j.value ->> 'evidence_kind', j.value ->> 'status_class', j.value ->> 'value_integer', j.value ->> 'value_decimal', 0, 0 FROM json_each(?1) AS j",
          chunk,
        ),
      ),
    );
    expect(yield* count("outcome_daily_metrics")).toBe(MAX_IMPORT_METRICS);
  }),
);
