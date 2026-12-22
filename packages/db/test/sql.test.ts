import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as Str from "effect/String";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { DatabaseError } from "../src/Errors.ts";
import {
  chunkRows,
  databaseFailureKind,
  makeDatabase,
  MAX_STATEMENT_BYTES,
  SCHEMA_MISMATCH_MESSAGE,
  sqliteContext,
} from "../src/Sql.ts";
import { databaseLayer } from "./support/layers.ts";

const Count = Schema.Struct({ n: Schema.Int });

describe("the D1 limits of a statement", () => {
  it.effect("refuses SQL text over 100 000 bytes before it runs", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const { sql } = db;
      // A literal fragment keeps the parameter count at zero.
      const padding = (bytes: number) => sql.literal(`/*${Str.repeat("x", bytes)}*/`);
      const fixed = "SELECT 1 AS n ".length + 4;
      const accepted = yield* db.all(
        "test.limit",
        Count,
        sql`SELECT 1 AS n ${padding(MAX_STATEMENT_BYTES - fixed)}`,
      );
      expect(accepted).toEqual([{ n: 1 }]);
      const refused = yield* Effect.flip(
        db.batch("test.limit", [sql`SELECT 1 AS n ${padding(MAX_STATEMENT_BYTES - fixed + 1)}`]),
      );
      expect(refused).toMatchObject({
        _tag: "@isagentready/db/LimitExceeded",
        limit: "statement_bytes",
        actual: MAX_STATEMENT_BYTES + 1,
      });
    }).pipe(Effect.provide(databaseLayer)),
  );

  it.effect("refuses more than 100 bound parameters and a value over 2 MB", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const { sql } = db;
      const tooMany = yield* Effect.flip(
        db.run("test.limit", sql`SELECT 1 WHERE 1 IN ${sql.in(Arr.makeBy(101, (i) => i))}`),
      );
      expect(tooMany).toMatchObject({ limit: "bound_parameters", actual: 101 });
      const tooLarge = yield* Effect.flip(
        db.run("test.limit", sql`SELECT length(${Str.repeat("x", 2_000_001)})`),
      );
      expect(tooLarge).toMatchObject({ limit: "value_bytes", actual: 2_000_001 });
    }).pipe(Effect.provide(databaseLayer)),
  );

  it.effect("accepts 100 bound parameters and a text or a blob of 2 MB", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase("", 0);
      const db = yield* database;
      yield* db.run("test.limit", db.sql`SELECT 1 WHERE 1 IN ${db.sql.in(Arr.range(1, 100))}`);
      yield* db.run("test.limit", db.sql`SELECT ${Str.repeat("x", 2_000_000)}`);
      yield* db.run("test.limit", db.sql`SELECT ${new Uint8Array(2_000_000)}`);
      expect(state.calls).toBe(3);
    }),
  );

  it.effect("counts the bytes of a blob and of a text outside ASCII", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase("", 0);
      const db = yield* database;
      const blob = yield* Effect.flip(
        db.run("test.limit", db.sql`SELECT ${new Uint8Array(2_000_001)}`),
      );
      expect(blob).toMatchObject({ limit: "value_bytes", actual: 2_000_001 });
      const text = yield* Effect.flip(
        db.run("test.limit", db.sql`SELECT ${Str.repeat("é", 1_000_001)}`),
      );
      expect(text).toMatchObject({ limit: "value_bytes", actual: 2_000_002 });
      expect(state.calls).toBe(0);
    }),
  );
});

describe("the errors of a row that does not match its schema", () => {
  // A schema message prints the decoded value. An e-mail address or a digest
  // in a row must not reach an error message or a log line.
  it.effect("hold no decoded value in the message or the log form", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      const secret = "owner-secret@example.com";
      const decoded = yield* Effect.flip(db.decodeOne("test.decode", Count, [{ n: secret }]));
      const encoded = yield* Effect.flip(db.json(BigInt(1)));
      for (const error of [decoded, encoded]) {
        expect(error._tag).toBe("@isagentready/db/DatabaseError");
        const forms = [error.message, String(error), Cause.pretty(Cause.fail(error))];
        for (const form of forms) {
          expect(form).not.toContain(secret);
          expect(form).not.toContain("1n");
        }
      }
      expect([decoded.message, encoded.message]).toEqual([
        SCHEMA_MISMATCH_MESSAGE,
        SCHEMA_MISMATCH_MESSAGE,
      ]);
    }).pipe(Effect.provide(databaseLayer)),
  );
});

/**
 * A connection whose first `failures` statements fail with the D1 text `message`. It counts
 * each statement that reaches it.
 */
const faultyDatabase = (message: string, failures: number) => {
  const executed: Array<string> = [];
  const state = { calls: 0, executed };
  const fail = (sql: string) => {
    state.calls += 1;
    executed.push(sql);
    return state.calls <= failures
      ? Effect.fail(
          new SqlError.SqlError({
            reason: new SqlError.UnknownError({
              cause: new Error(message),
              message: "Failed to execute statement",
              operation: "execute",
            }),
          }),
        )
      : Effect.succeed([{ n: 1 }]);
  };
  const connection: SqlConnection.Connection = {
    execute: fail,
    executeRaw: fail,
    executeStream: () => Stream.empty,
    executeValues: (sql) => Effect.map(fail(sql), () => [[1]]),
    executeValuesUnprepared: (sql) => Effect.map(fail(sql), () => [[1]]),
    executeUnprepared: fail,
  };
  const batch = {
    run: (statements: ReadonlyArray<Statement.Statement<unknown>>) =>
      Effect.map(
        Effect.forEach(statements, (statement) => fail(statement.compile()[0])),
        (results) => results,
      ),
  };
  return {
    state,
    database: Effect.flatMap(sqliteContext({ connection, batch, driver: "test" }), (context) =>
      Effect.provide(makeDatabase, context),
    ),
  };
};

const overloaded = "D1 DB is overloaded. Requests queued for too long.";

describe("a transient D1 failure of a read", () => {
  it.effect("runs the read again after a short delay and returns its rows", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase(overloaded, 2);
      const db = yield* database;
      const fiber = yield* Effect.forkChild(db.all("test.read", Count, db.sql`SELECT 1 AS n`));
      yield* TestClock.adjust("5 seconds");
      const rows = yield* Fiber.join(fiber);
      expect(rows).toEqual([{ n: 1 }]);
      expect(state.calls).toBe(3);
    }),
  );

  it.effect("gives up after three more attempts and keeps the D1 text in the error", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase("Network connection lost.", 10);
      const db = yield* database;
      const fiber = yield* Effect.forkChild(
        Effect.flip(db.first("test.read", Count, db.sql`SELECT 1 AS n`)),
      );
      yield* TestClock.adjust("1 minute");
      const error = yield* Fiber.join(fiber);
      expect(state.calls).toBe(4);
      expect(error).toMatchObject({
        _tag: "@isagentready/db/DatabaseError",
        operation: "test.read",
      });
      expect(databaseFailureKind(error)).toBe("connection_lost");
    }),
  );

  it.effect("retries a batch of reads, but never a write", () =>
    Effect.gen(function* () {
      const reads = faultyDatabase(overloaded, 1);
      const readDb = yield* reads.database;
      const fiber = yield* Effect.forkChild(
        readDb.batch("test.batch", [readDb.sql`SELECT 1 AS n`, readDb.sql`SELECT 2 AS n`]),
      );
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      expect(reads.state.calls).toBe(3);

      const writes = faultyDatabase(overloaded, 1);
      const writeDb = yield* writes.database;
      const failed = yield* Effect.flip(
        writeDb.run("test.write", writeDb.sql`UPDATE batch_assertions SET ok = 1 RETURNING ok`),
      );
      expect(failed._tag).toBe("@isagentready/db/DatabaseError");
      expect(writes.state.calls).toBe(1);

      const mixed = faultyDatabase(overloaded, 1);
      const mixedDb = yield* mixed.database;
      yield* Effect.flip(
        mixedDb.batch("test.batch", [
          mixedDb.sql`SELECT 1 AS n`,
          mixedDb.sql`DELETE FROM batch_assertions WHERE id = 2`,
        ]),
      );
      expect(mixed.state.calls).toBe(1);
    }),
  );

  it.effect("waits before the next attempt", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase(overloaded, 1);
      const db = yield* database;
      const fiber = yield* Effect.forkChild(db.all("test.read", Count, db.sql`SELECT 1 AS n`));
      // The first delay is 100 ms with a jitter of 20 percent: never under 80 ms.
      yield* TestClock.adjust("79 millis");
      expect(state.calls).toBe(1);
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(fiber)).toEqual([{ n: 1 }]);
      expect(state.calls).toBe(2);
    }),
  );

  it.effect("writes one warning for each retry, and none for the last failure", () =>
    Effect.gen(function* () {
      const warnings: Array<unknown> = [];
      const capture = Logger.layer([
        Logger.make(({ message }) => {
          warnings.push(message);
        }),
      ]);
      const { database } = faultyDatabase(overloaded, 10);
      const db = yield* database;
      const fiber = yield* Effect.forkChild(
        Effect.flip(db.all("test.read", Count, db.sql`SELECT 1 AS n`)).pipe(
          Effect.provide(capture),
        ),
      );
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(fiber);
      expect(warnings).toHaveLength(3);
    }),
  );

  it.effect("never retries a SELECT that a second statement follows", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase(overloaded, 1);
      const db = yield* database;
      yield* Effect.flip(
        db.run(
          "test.write",
          db.sql`SELECT 1 WHERE 0; INSERT INTO batch_assertions (id, ok) VALUES (2, 1) RETURNING ok`,
        ),
      );
      expect(state.calls).toBe(1);
    }),
  );

  it.effect("never retries a write that reads its rows with a SELECT", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase(overloaded, 1);
      const db = yield* database;
      const fiber = yield* Effect.forkChild(
        Effect.result(
          db.run("test.write", db.sql`INSERT INTO batch_assertions (id, ok) SELECT 2, 1`),
        ),
      );
      yield* TestClock.adjust("5 seconds");
      expect((yield* Fiber.join(fiber))._tag).toBe("Failure");
      expect(state.calls).toBe(1);
    }),
  );

  it.effect("runs the statements of a batch as they were when the batch was made", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase(overloaded, 1);
      const db = yield* database;
      const statements = [db.sql`SELECT 1 AS n`];
      const pending = db.batch("test.batch", statements);
      // A caller changes its array after it made the batch: the batch must not see the write.
      statements.push(db.sql`INSERT INTO batch_assertions (id, ok) VALUES (2, 1)`);
      const fiber = yield* Effect.forkChild(pending);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      expect(Arr.filter(state.executed, Str.includes("INSERT"))).toEqual([]);
      expect(state.calls).toBe(2);
    }),
  );

  it.effect("does not retry a failure that is not transient", () =>
    Effect.gen(function* () {
      const { state, database } = faultyDatabase("D1_ERROR: no such table: missing", 10);
      const db = yield* database;
      const error = yield* Effect.flip(db.all("test.read", Count, db.sql`SELECT 1 AS n`));
      expect(state.calls).toBe(1);
      expect(databaseFailureKind(error)).toBe("other");
    }),
  );
});

describe("the kind of a database failure", () => {
  it("names each transient D1 failure and nothing else", () => {
    const kind = (message: string) =>
      databaseFailureKind(new DatabaseError({ operation: "test", message }));
    expect(kind(`Failed to execute statement: D1_ERROR: ${overloaded}`)).toBe("overloaded");
    expect(kind("D1 DB is overloaded. Too many requests queued.")).toBe("overloaded");
    expect(kind("Network connection lost.")).toBe("connection_lost");
    expect(kind("Internal error in D1 DB storage caused object to be reset.")).toBe("reset");
    expect(kind("D1 DB reset because its code was updated.")).toBe("reset");
    expect(kind("UNIQUE constraint failed: websites.domain")).toBe("other");
    expect(kind(SCHEMA_MISMATCH_MESSAGE)).toBe("other");
  });
});

describe("the rows of a batch result", () => {
  it.effect("without a row are a database error for one expected row", () =>
    Effect.gen(function* () {
      const db = yield* makeDatabase;
      for (const rows of [[], undefined]) {
        expect(yield* Effect.flip(db.decodeOne("test.decode", Count, rows))).toMatchObject({
          _tag: "@isagentready/db/DatabaseError",
          operation: "test.decode",
          message: "no row",
        });
      }
    }).pipe(Effect.provide(databaseLayer)),
  );
});

describe("the chunks of rows for one JSON parameter", () => {
  // Each row counts one byte more than its text, for the comma. The brackets count two.
  const chunks = (sizes: ReadonlyArray<number>, maxBytes: number) =>
    chunkRows(sizes, (size) => size, maxBytes);

  it("fill a chunk up to the limit and start the next one after it", () => {
    expect(chunks([3, 3], 10)).toEqual([[3, 3]]);
    expect(chunks([3, 3], 9)).toEqual([[3], [3]]);
    expect(chunks([3, 3, 3, 3, 3], 10)).toEqual([[3, 3], [3, 3], [3]]);
  });

  it("keep a row over the limit alone, and are empty without rows", () => {
    expect(chunks([20, 1, 1], 10)).toEqual([[20], [1, 1]]);
    expect(chunks([], 10)).toEqual([]);
  });
});
