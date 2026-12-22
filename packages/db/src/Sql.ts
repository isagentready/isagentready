import * as D1Client from "@effect/sql-d1/D1Client";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Str from "effect/String";
import type * as SqlError from "effect/sql/SqlError";
import type * as Statement from "effect/sql/Statement";
import * as SqlStatement from "effect/sql/Statement";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as Reactivity from "effect/reactivity/Reactivity";
import { BatchConflict, DatabaseError, LimitExceeded } from "./Errors.ts";

/** D1 rejects a statement with more than 100 bound parameters. */
export const MAX_BOUND_PARAMETERS = 100;

/** D1 rejects a string, a blob or a row over 2 000 000 bytes. */
export const MAX_VALUE_BYTES = 2_000_000;

/** D1 rejects a statement whose SQL text is over 100 000 bytes. */
export const MAX_STATEMENT_BYTES = 100_000;

/** One result row as the driver returns it. */
export type Row = Readonly<Record<string, unknown>>;

type AnyStatement = Statement.Statement<Row>;

/**
 * Runs statements as one atomic D1 batch. All statements succeed, or all roll
 * back. The app provides `SqlBatch.d1` over the D1 binding. The tests provide
 * a layer on SQLite or on local D1.
 */
export class SqlBatch extends Context.Service<
  SqlBatch,
  {
    readonly run: (
      statements: ReadonlyArray<AnyStatement>,
    ) => Effect.Effect<ReadonlyArray<ReadonlyArray<Row>>, SqlError.SqlError>;
  }
>()("@isagentready/db/SqlBatch") {
  /** The batch of the `@effect/sql-d1` client. */
  static readonly d1: Layer.Layer<SqlBatch, never, D1Client.D1Client> = Layer.effect(
    SqlBatch,
    Effect.gen(function* () {
      const client = yield* D1Client.D1Client;
      return SqlBatch.of({ run: (statements) => client.batch(statements) });
    }),
  );
}

/**
 * A `SqlClient` with the SQLite dialect over one connection, and its
 * `SqlBatch`, as one context. A driver outside a Worker uses it: the tests on
 * SQLite and the operator tools on the D1 HTTP API.
 */
export const sqliteContext = (options: {
  readonly connection: SqlConnection.Connection;
  readonly batch: SqlBatch["Service"];
  readonly driver: string;
}): Effect.Effect<Context.Context<SqlClient.SqlClient | SqlBatch>> =>
  Effect.map(
    SqlClient.make({
      acquirer: Effect.succeed(options.connection),
      compiler: SqlStatement.makeCompilerSqlite(),
      driver: options.driver,
      spanAttributes: [],
    }),
    (client) =>
      Context.make(SqlClient.SqlClient, client).pipe(Context.add(SqlBatch, options.batch)),
  ).pipe(Effect.provide(Reactivity.layer));

const encoder = new TextEncoder();

const byteLength = (value: unknown): number => {
  if (Predicate.isString(value)) {
    return encoder.encode(value).length;
  }
  return value instanceof Uint8Array ? value.length : 0;
};

/** Fails when the compiled statement passes a D1 limit. */
const checkLimits = (
  operation: string,
  statement: AnyStatement,
): Effect.Effect<void, LimitExceeded> => {
  const [text, params] = statement.compile();
  const statementBytes = byteLength(text);
  if (statementBytes > MAX_STATEMENT_BYTES) {
    return Effect.fail(
      new LimitExceeded({ operation, limit: "statement_bytes", actual: statementBytes }),
    );
  }
  if (params.length > MAX_BOUND_PARAMETERS) {
    return Effect.fail(
      new LimitExceeded({ operation, limit: "bound_parameters", actual: params.length }),
    );
  }
  const largest = Arr.reduce(params, 0, (max, value) => Math.max(max, byteLength(value)));
  return largest > MAX_VALUE_BYTES
    ? Effect.fail(new LimitExceeded({ operation, limit: "value_bytes", actual: largest }))
    : Effect.void;
};

const causeMessages = (cause: unknown): ReadonlyArray<string> => {
  if (cause instanceof Error) {
    return [cause.message, ...causeMessages(cause.cause)];
  }
  return Predicate.isString(cause) ? [cause] : [];
};

/** The text of the error and of each cause. D1 puts the constraint name in a cause. */
const describe = (error: SqlError.SqlError): string =>
  Arr.join(Arr.dedupe([error.message, ...causeMessages(error.reason.cause)]), ": ");

/**
 * The message of a schema failure. A schema message can name the keys of a
 * JSON record or print a value from a custom check, and a row can hold an
 * e-mail address or a digest, so the message is fixed.
 */
export const SCHEMA_MISMATCH_MESSAGE = "the value does not match its schema";

const toDatabaseError =
  (operation: string) =>
  (error: SqlError.SqlError | Schema.SchemaError): DatabaseError =>
    new DatabaseError({
      operation,
      message: error._tag === "SchemaError" ? SCHEMA_MISMATCH_MESSAGE : describe(error),
    });

/** The batch assertion constraint of `0001_initial.sql`. */
const ASSERTION_CONSTRAINT = "batch_assertion_failed";

const fromBatchError =
  (operation: string) =>
  (error: SqlError.SqlError): DatabaseError | BatchConflict => {
    const message = describe(error);
    return Str.includes(ASSERTION_CONSTRAINT)(message)
      ? new BatchConflict({ operation })
      : new DatabaseError({ operation, message });
  };

/**
 * The kind of a database failure. The log names the kind, never the message: a message can
 * hold a constraint name or a value of the statement.
 *
 * - `overloaded`: the D1 queue was full or too slow. D1 error 7429.
 * - `connection_lost`: the connection to the database broke.
 * - `reset`: the database object restarted.
 * - `other`: each other failure. A retry does not help.
 */
export type DatabaseFailureKind = "overloaded" | "connection_lost" | "reset" | "other";

/** The texts of the transient D1 failures (developers.cloudflare.com/d1/observability/debug-d1/). */
const transientTexts: ReadonlyArray<readonly [string, DatabaseFailureKind]> = [
  ["D1 DB is overloaded", "overloaded"],
  ["Network connection lost", "connection_lost"],
  ["storage caused object to be reset", "reset"],
  ["reset because its code was updated", "reset"],
];

/** The kind of a failure of a query or a batch, from the D1 text of a `DatabaseError`. */
export const databaseFailureKind = (
  error: DatabaseError | LimitExceeded | BatchConflict,
): DatabaseFailureKind =>
  error._tag === "@isagentready/db/DatabaseError"
    ? Arr.findFirst(transientTexts, ([text]) => Str.includes(text)(error.message)).pipe(
        Option.match({ onNone: () => "other", onSome: ([, kind]) => kind }),
      )
    : "other";

const isTransient = (error: DatabaseError | LimitExceeded | BatchConflict): boolean =>
  databaseFailureKind(error) !== "other";

/**
 * The retries of a transient failure: three more attempts after about 100, 200 and 400 ms.
 * A D1 overload passes in seconds, and it refuses only a part of the queries. One bound
 * keeps a request short when the database stays down.
 */
const READ_RETRIES = 3;
const readRetry = Schedule.jittered(Schedule.exponential("100 millis"));

/**
 * A statement that only reads: one `SELECT`, with no second statement after a semicolon.
 * D1 can run it again without a change. A semicolon inside a string literal also stops the
 * retry: a statement that is not clearly a read runs once.
 */
const isRead = (statement: AnyStatement): boolean =>
  /^\s*SELECT\b[^;]*;?\s*$/iu.test(statement.compile()[0]);

/**
 * Runs a read again after a transient failure. A write runs once: D1 can commit a write and
 * still report a lost connection.
 */
const retryRead =
  (operation: string, reads: boolean) =>
  <A, E extends DatabaseError | LimitExceeded | BatchConflict>(
    effect: Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    reads
      ? Effect.flatMap(Ref.make(0), (failures) =>
          effect.pipe(
            Effect.tapError((error) =>
              Effect.flatMap(
                Ref.updateAndGet(failures, (count) => count + 1),
                (count) =>
                  isTransient(error) && count <= READ_RETRIES
                    ? Effect.logWarning("A database read failed and runs again").pipe(
                        Effect.annotateLogs({ operation, failure: databaseFailureKind(error) }),
                      )
                    : Effect.void,
              ),
            ),
            Effect.retry({ schedule: readRetry, times: READ_RETRIES, while: isTransient }),
          ),
        )
      : effect;

/** The SQL helpers that each context module uses. */
export interface Database {
  readonly sql: SqlClient.SqlClient;
  /** Runs one statement and decodes each row. */
  readonly all: <S extends Schema.Top>(
    operation: string,
    schema: S,
    statement: AnyStatement,
  ) => Effect.Effect<
    ReadonlyArray<S["Type"]>,
    DatabaseError | LimitExceeded,
    S["DecodingServices"]
  >;
  /** Runs one statement and decodes the first row, if any. */
  readonly first: <S extends Schema.Top>(
    operation: string,
    schema: S,
    statement: AnyStatement,
  ) => Effect.Effect<
    Option.Option<S["Type"]>,
    DatabaseError | LimitExceeded,
    S["DecodingServices"]
  >;
  /** Runs one statement and returns the raw rows. Use `RETURNING` to count changed rows. */
  readonly run: (
    operation: string,
    statement: AnyStatement,
  ) => Effect.Effect<ReadonlyArray<Row>, DatabaseError | LimitExceeded>;
  /**
   * Runs the statements as one atomic batch without a batch assertion. Each
   * statement must stay inside the D1 limits.
   */
  readonly batch: (
    operation: string,
    statements: ReadonlyArray<AnyStatement>,
  ) => Effect.Effect<ReadonlyArray<ReadonlyArray<Row>>, DatabaseError | LimitExceeded>;
  /**
   * Runs the statements as one atomic batch with one or more batch
   * assertions. A failed assertion gives `BatchConflict`.
   */
  readonly checkedBatch: (
    operation: string,
    statements: ReadonlyArray<AnyStatement>,
  ) => Effect.Effect<
    ReadonlyArray<ReadonlyArray<Row>>,
    BatchConflict | DatabaseError | LimitExceeded
  >;
  /** Decodes the rows of one batch result. */
  readonly decodeAll: <S extends Schema.Top>(
    operation: string,
    schema: S,
    rows: ReadonlyArray<Row> | undefined,
  ) => Effect.Effect<ReadonlyArray<S["Type"]>, DatabaseError, S["DecodingServices"]>;
  /** Decodes the first row of one batch result. No row is a `DatabaseError`. */
  readonly decodeOne: <S extends Schema.Top>(
    operation: string,
    schema: S,
    rows: ReadonlyArray<Row> | undefined,
  ) => Effect.Effect<S["Type"], DatabaseError, S["DecodingServices"]>;
  /**
   * The batch assertion: it fails the batch when the statement before it
   * changed no row. Put it directly after a compare-and-set.
   */
  readonly assertChanged: AnyStatement;
  /** The batch assertion for a statement that must change exactly `count` rows. */
  readonly assertChanges: (count: number) => AnyStatement;
  /** One JSON text parameter for `json_each`. It carries any number of rows. */
  readonly json: (value: unknown) => Effect.Effect<string, DatabaseError>;
  /**
   * JSON array texts for `json_each`, each under `MAX_JSON_CHUNK_BYTES`.
   * Use one statement per chunk when the rows can pass the 2 MB value limit.
   */
  readonly jsonChunks: (
    rows: ReadonlyArray<unknown>,
  ) => Effect.Effect<ReadonlyArray<string>, DatabaseError>;
}

const JsonText = Schema.fromJsonString(Schema.Unknown);

/** Builds the SQL helpers from the SQL client and the batch service. */
export const makeDatabase: Effect.Effect<Database, never, SqlClient.SqlClient | SqlBatch> =
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const batcher = yield* SqlBatch;

    const run: Database["run"] = (operation, statement) =>
      checkLimits(operation, statement).pipe(
        Effect.andThen(
          Effect.mapError(statement, toDatabaseError(operation)).pipe(
            retryRead(operation, isRead(statement)),
          ),
        ),
      );

    const decodeAll: Database["decodeAll"] = (operation, schema, rows) =>
      Schema.decodeEffect(Schema.Array(schema))(rows ?? []).pipe(
        Effect.mapError(toDatabaseError(operation)),
      );

    const decodeOne: Database["decodeOne"] = (operation, schema, rows) =>
      decodeAll(operation, schema, rows).pipe(
        Effect.flatMap((decoded) =>
          Effect.fromOption(Arr.head(decoded)).pipe(
            Effect.mapError(() => new DatabaseError({ operation, message: "no row" })),
          ),
        ),
      );

    const all: Database["all"] = (operation, schema, statement) =>
      run(operation, statement).pipe(Effect.flatMap((rows) => decodeAll(operation, schema, rows)));

    const first: Database["first"] = (operation, schema, statement) =>
      Effect.map(all(operation, schema, statement), Arr.head);

    const checkedBatch: Database["checkedBatch"] = (operation, input) => {
      // One copy for the checks, the read decision and the run: a later change of the caller's
      // array cannot add a write to a batch that retries.
      const statements = Arr.copy(input);
      return Effect.forEach(statements, (statement) => checkLimits(operation, statement), {
        discard: true,
      }).pipe(
        Effect.andThen(
          batcher
            .run(statements)
            .pipe(
              Effect.mapError(fromBatchError(operation)),
              retryRead(operation, statements.length > 0 && Arr.every(statements, isRead)),
            ),
        ),
      );
    };

    const batch: Database["batch"] = (operation, statements) =>
      checkedBatch(operation, statements).pipe(
        Effect.mapError((error) =>
          error._tag === "@isagentready/db/BatchConflict"
            ? new DatabaseError({ operation, message: "unexpected batch assertion" })
            : error,
        ),
      );

    const json: Database["json"] = (value) =>
      Schema.encodeEffect(JsonText)(value).pipe(Effect.mapError(toDatabaseError("json")));

    const jsonChunks: Database["jsonChunks"] = (rows) =>
      Effect.map(Effect.forEach(rows, json), (texts) =>
        Arr.map(chunkRows(texts, byteLength), (chunk) => `[${Arr.join(chunk, ",")}]`),
      );

    return {
      sql,
      jsonChunks,
      all,
      first,
      run,
      batch,
      checkedBatch,
      decodeAll,
      decodeOne,
      json,
      assertChanged: sql`UPDATE batch_assertions SET ok = (changes() = 1) WHERE id = 1`,
      assertChanges: (count) =>
        sql`UPDATE batch_assertions SET ok = (changes() = ${count}) WHERE id = 1`,
    };
  });

/** The services that the layer of each context module needs. */
export type DatabaseServices = SqlClient.SqlClient | SqlBatch | SecureRandom.SecureRandom;

/** The changed-row count of a statement with `RETURNING`. */
export const changed = (rows: ReadonlyArray<Row> | undefined): number => rows?.length ?? 0;

/** The value of `Option` or `null`, for a nullable column. */
export const orNull = <A>(option: Option.Option<A>): A | null => Option.getOrNull(option);

/** Groups rows by a key, in row order. */
export const groupBy = <A>(
  rows: ReadonlyArray<A>,
  key: (row: A) => string,
): ReadonlyMap<string, ReadonlyArray<A>> => {
  const groups = new Map<string, Array<A>>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) {
      groups.set(key(row), [row]);
    } else {
      group.push(row);
    }
  }
  return groups;
};

/** The largest JSON text that one `json_each` parameter carries. D1 allows 2 MB per value. */
export const MAX_JSON_CHUNK_BYTES = 1_000_000;

/**
 * Splits rows into chunks whose JSON text stays under `maxBytes`, so that
 * each chunk fits in one bound parameter. One row larger than the limit
 * stays alone in its chunk, and the limit check of the statement rejects it.
 */
export const chunkRows = <A>(
  rows: ReadonlyArray<A>,
  sizeOf: (row: A) => number,
  maxBytes: number = MAX_JSON_CHUNK_BYTES,
): ReadonlyArray<ReadonlyArray<A>> => {
  const chunks: Array<Array<A>> = [];
  let current: Array<A> = [];
  let size = 2;
  for (const row of rows) {
    const rowSize = sizeOf(row) + 1;
    if (current.length > 0 && size + rowSize > maxBytes) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    current.push(row);
    size += rowSize;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
};

/**
 * A random UUID v4 as SQL text, for a statement that creates one row per
 * matching row and cannot know the row count in advance.
 */
export const UUID_V4_SQL =
  "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2)" +
  " || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2)" +
  " || '-' || hex(randomblob(6)))";
