import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import { D1BatchFailed, RelayApi, type RelayResult, type RelayValue } from "./RelayApi.ts";

/** A D1 database without migrations. Each test creates its own tables. */
const RelayDatabase = Cloudflare.D1.Database("RelayDatabase", {});

type Bound = string | number | null | Uint8Array;

const toBound = (value: RelayValue): Effect.Effect<Bound, D1BatchFailed> =>
  Predicate.isObject(value)
    ? Result.match(Hex.decode(value.blob), {
        onFailure: (error) => Effect.fail(new D1BatchFailed({ message: error.message })),
        onSuccess: (bytes) => Effect.succeed(bytes),
      })
    : Effect.succeed(value);

/** D1 returns a BLOB column as an array of byte values. */
const toRelayValue = (value: unknown): RelayValue => {
  if (Arr.isArray(value)) {
    return { blob: Hex.encode(Uint8Array.from(Arr.filter(value, Predicate.isNumber))) };
  }
  if (value instanceof ArrayBuffer) {
    return { blob: Hex.encode(new Uint8Array(value)) };
  }
  return Predicate.isString(value) || Predicate.isNumber(value) ? value : null;
};

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The relay Worker. It has no logic of its own: it forwards each batch to D1. */
export default class D1Relay extends Cloudflare.Worker<D1Relay>()(
  "D1Relay",
  { main: import.meta.url },
  Effect.gen(function* () {
    const database = yield* Cloudflare.D1.QueryDatabase(RelayDatabase);

    const handlers = HttpApiBuilder.group(RelayApi, "relay", (group) =>
      group.handle("batch", ({ payload }) =>
        Effect.gen(function* () {
          const db = yield* database.raw;
          const prepared = yield* Effect.forEach(payload.statements, (statement) =>
            Effect.map(Effect.forEach(statement.params, toBound), (params) =>
              db.prepare(statement.sql).bind(...params),
            ),
          );
          const responses = yield* Effect.tryPromise({
            try: () => db.batch<Record<string, unknown>>(prepared),
            catch: (cause) => new D1BatchFailed({ message: messageOf(cause) }),
          });
          const results: ReadonlyArray<RelayResult> = Arr.map(responses, (response) => ({
            rows: Arr.map(response.results, Record.map(toRelayValue)),
            changes: response.meta.changes,
            lastRowId: response.meta.last_row_id ?? null,
          }));
          return { results };
        }),
      ),
    );

    return {
      fetch: HttpApiBuilder.layer(RelayApi).pipe(
        Layer.provide(handlers),
        Layer.provide([HttpPlatform.layer, Etag.layer]),
        HttpRouter.toHttpEffect,
      ),
    };
  }).pipe(Effect.provide(Cloudflare.D1.QueryDatabaseBinding)),
) {}
