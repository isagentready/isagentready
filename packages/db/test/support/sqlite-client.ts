import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import * as Stream from "effect/Stream";
import { SqlBatch, sqliteContext } from "../../src/Sql.ts";
import { migrations } from "./migrations.ts";

/**
 * An in-memory SQLite database for tests. It applies the SQL migrations of
 * this package and sets the D1 limits (100 bound parameters, 2 000 000 bytes
 * per value, 50 bytes per LIKE or GLOB pattern), so a query meets the same schema, constraints and limits as on
 * D1. A batch runs in one transaction, as a D1 batch does.
 */
const toSqlError = (cause: unknown): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: SqlError.classifySqliteError(cause, {
      operation: "execute",
      message: cause instanceof Error ? cause.message : String(cause),
    }),
  });

const toInput = (value: unknown): Effect.Effect<SQLInputValue, SqlError.SqlError> =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "bigint" ||
  value instanceof Uint8Array
    ? Effect.succeed(value)
    : Effect.fail(toSqlError(new TypeError(`Unsupported SQL parameter: ${typeof value}`)));

const run = (db: DatabaseSync, sql: string, params: ReadonlyArray<unknown>) =>
  Effect.flatMap(Effect.forEach(params, toInput), (inputs) =>
    Effect.try({ try: () => db.prepare(sql).all(...inputs), catch: toSqlError }),
  );

const valuesOf = (db: DatabaseSync, sql: string, params: ReadonlyArray<unknown>) =>
  Effect.map(
    run(db, sql, params),
    Arr.map((row) => Record.values(row)),
  );

/** One statement as the connection ran it: the SQL text and the bound values. */
export interface RecordedStatement {
  readonly sql: string;
  readonly params: ReadonlyArray<unknown>;
}

const makeConnection = (
  db: DatabaseSync,
  log: Array<RecordedStatement> | undefined,
): SqlConnection.Connection => ({
  execute: (sql, params) => {
    log?.push({ sql, params });
    return run(db, sql, params);
  },
  executeRaw: (sql, params) => run(db, sql, params),
  executeStream: (sql, params) => Stream.fromIterableEffect(run(db, sql, params)),
  executeValues: (sql, params) => valuesOf(db, sql, params),
  executeValuesUnprepared: (sql, params) => valuesOf(db, sql, params),
  executeUnprepared: (sql, params) => run(db, sql, params),
});

const exec = (db: DatabaseSync, sql: string) =>
  Effect.try({ try: () => db.exec(sql), catch: toSqlError });

/** One D1 batch: all statements in one transaction. */
const runBatch = (
  db: DatabaseSync,
  statements: ReadonlyArray<Statement.Statement<unknown>>,
  log: Array<RecordedStatement> | undefined,
) =>
  exec(db, "BEGIN").pipe(
    Effect.andThen(
      Effect.forEach(statements, (statement) => {
        const [sql, params] = statement.compile();
        log?.push({ sql, params });
        return run(db, sql, params);
      }),
    ),
    Effect.tap(() => exec(db, "COMMIT")),
    Effect.tapError(() => Effect.ignore(exec(db, "ROLLBACK"))),
  );

const makeLayer = (log?: Array<RecordedStatement>): Layer.Layer<SqlClient.SqlClient | SqlBatch> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const db = new DatabaseSync(":memory:");
      db.limits.variableNumber = 100;
      db.limits.length = 2_000_000;
      db.limits.likePatternLength = 50;
      db.exec("PRAGMA foreign_keys = ON");
      for (const migration of migrations) {
        db.exec(migration.sql);
      }
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
      return yield* sqliteContext({
        connection: makeConnection(db, log),
        batch: SqlBatch.of({ run: (statements) => runBatch(db, statements, log) }),
        driver: "node-sqlite-test",
      });
    }),
  );

/** A fresh database with each migration applied, as `SqlClient` and `SqlBatch`. */
export const sqliteTestLayer: Layer.Layer<SqlClient.SqlClient | SqlBatch> = makeLayer();

/**
 * As `sqliteTestLayer`, and each statement goes into `log`, also each
 * statement of a batch. A test
 * reads the statement of a service call and checks its query plan.
 */
export const recordingSqliteTestLayer = (
  log: Array<RecordedStatement>,
): Layer.Layer<SqlClient.SqlClient | SqlBatch> => makeLayer(log);
