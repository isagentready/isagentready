/**
 * The data layer of `packages/db` on a D1 database through the Cloudflare
 * HTTP query API (`POST /accounts/{account}/d1/database/{database}/query`).
 * An operator runs the benchmark commands with it; a Worker uses the D1
 * binding instead.
 *
 * - One statement sends `{ sql, params }`. A batch sends
 *   `{ batch: [{ sql, params }] }`, which D1 runs as one transaction.
 * - The API binds a value as JSON, so the client sends bytes as an array of
 *   numbers and a boolean as 1 or 0, as the D1 binding stores them.
 * - The API returns a BLOB as an array of numbers. The client gives it back
 *   as a `Uint8Array`, as the binding does.
 */
import { SqlBatch, sqliteContext } from "@isagentready/db/Sql";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";

/** The account, the database and the API token of one D1 database. */
interface D1HttpConfig {
  readonly accountId: string;
  readonly databaseId: string;
  readonly apiToken: Redacted.Redacted;
}

type Row = Readonly<Record<string, unknown>>;

const Envelope = Schema.Struct({
  success: Schema.Boolean,
  errors: Schema.optionalKey(Schema.Array(Schema.Struct({ message: Schema.String }))),
  result: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          results: Schema.optionalKey(
            Schema.NullOr(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
          ),
        }),
      ),
    ),
  ),
});

const toSqlError = (message: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: SqlError.classifySqliteError(new Error(message), { operation: "execute", message }),
  });

/** A bound value as the D1 binding stores it. */
const toParam = (value: unknown): unknown => {
  if (Predicate.isBoolean(value)) {
    return value ? 1 : 0;
  }
  return value instanceof Uint8Array ? Array.from(value) : value;
};

const isByteArray = (value: unknown): value is ReadonlyArray<number> =>
  Arr.isArray(value) && Arr.every(value, (item) => Predicate.isNumber(item));

/** A result value as the D1 binding returns it: a BLOB is a `Uint8Array`. */
const fromValue = (value: unknown): unknown =>
  isByteArray(value) ? Uint8Array.from(value) : value;

const fromRow = (row: Row): Row => Record.map(row, fromValue);

interface Query {
  readonly sql: string;
  readonly params: ReadonlyArray<unknown>;
}

/** Sends one query or one batch and returns the rows of each statement. */
const makeSend =
  (config: D1HttpConfig, client: HttpClient.HttpClient) =>
  (
    body:
      | { readonly sql: string; readonly params: ReadonlyArray<unknown> }
      | { readonly batch: ReadonlyArray<Query> },
  ): Effect.Effect<ReadonlyArray<ReadonlyArray<Row>>, SqlError.SqlError> =>
    Effect.gen(function* () {
      const request = yield* HttpClientRequest.post(
        `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`,
      ).pipe(
        HttpClientRequest.bearerToken(Redacted.value(config.apiToken)),
        HttpClientRequest.bodyJson(body),
      );
      const response = yield* client.execute(request);
      const envelope = yield* HttpClientResponse.schemaBodyJson(Envelope)(response);
      if (!envelope.success) {
        const messages = Arr.map(envelope.errors ?? [], (error) => error.message);
        return yield* toSqlError(Arr.join(messages, "; ") || `HTTP ${response.status}`);
      }
      return Arr.map(envelope.result ?? [], (item) => Arr.map(item.results ?? [], fromRow));
    }).pipe(
      Effect.catchTags({
        HttpClientError: (error) => Effect.fail(toSqlError(error.message)),
        HttpBodyError: (error) => Effect.fail(toSqlError(error.message)),
        SchemaError: (error) => Effect.fail(toSqlError(error.message)),
      }),
    );

/** `SqlClient` and `SqlBatch` on one D1 database through the HTTP query API. */
export const d1HttpLayer = (
  config: D1HttpConfig,
): Layer.Layer<SqlClient.SqlClient | SqlBatch, never, HttpClient.HttpClient> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const send = makeSend(config, yield* HttpClient.HttpClient);
      const rows = (sql: string, params: ReadonlyArray<unknown>) =>
        Effect.map(send({ sql, params: Arr.map(params, toParam) }), (results) => results[0] ?? []);
      const values = (sql: string, params: ReadonlyArray<unknown>) =>
        Effect.map(
          rows(sql, params),
          Arr.map((row) => Record.values(row)),
        );
      const connection: SqlConnection.Connection = {
        execute: (sql, params) => rows(sql, params),
        executeRaw: (sql, params) => rows(sql, params),
        executeStream: (sql, params) => Stream.fromIterableEffect(rows(sql, params)),
        executeValues: (sql, params) => values(sql, params),
        executeValuesUnprepared: (sql, params) => values(sql, params),
        executeUnprepared: (sql, params) => rows(sql, params),
      };
      const batch = SqlBatch.of({
        run: (statements) =>
          send({
            batch: Arr.map(statements, (statement) => {
              const [sql, params] = statement.compile();
              return { sql, params: Arr.map(params, toParam) };
            }),
          }),
      });
      return yield* sqliteContext({ connection, batch, driver: "d1-http" });
    }),
  );
