/**
 * Runs one input as one batch on a local D1 database:
 *
 *     node tooling/d1/local.ts <state-dir> [input]
 *
 * The input is a SQL file, or a JSON file in the shape of the `--batch`
 * option of `cf d1 query` (`[{ "sql": "..." }]`). Without an input, the
 * script reads SQL from stdin. It writes the D1 results as a JSON array to
 * stdout, in the shape of `wrangler d1 execute --json`. On a failure it
 * writes `{ "error": { "text": ... } }` to stderr and exits with status 1.
 * SQLite rolls back the full batch when a statement fails.
 *
 * Miniflare is pinned at the version that wrangler 4.81.1 uses, so the
 * SQLite build and the D1 limits are the same as `wrangler d1 execute --local`.
 * The SQL splitter is the one of the remote load (`tools/etl/src/SqlStatements.ts`).
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { Miniflare, NoOpLog } from "miniflare";
import { splitStatements } from "./sql-statements.ts";

class LocalD1Error extends Schema.TaggedError<LocalD1Error>()(
  "@isagentready/tooling/LocalD1Error",
  { text: Schema.String },
) {}

const BatchFile = Schema.fromJsonString(Schema.Array(Schema.Struct({ sql: Schema.String })));
const ErrorJson = Schema.fromJsonString(
  Schema.Struct({ error: Schema.Struct({ text: Schema.String }) }),
);
const ResultsJson = Schema.fromJsonString(Schema.Unknown);

const fail = (cause: unknown): LocalD1Error =>
  new LocalD1Error({ text: cause instanceof Error ? cause.message : String(cause) });

/** The statements of the input, one batch. */
const statementsOf = (
  input: string | undefined,
): Effect.Effect<ReadonlyArray<string>, LocalD1Error, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(input ?? "/dev/stdin").pipe(Effect.mapError(fail));
    if (input !== undefined && Str.endsWith(".json")(input)) {
      const batch = yield* Schema.decodeEffect(BatchFile)(text).pipe(Effect.mapError(fail));
      return Arr.map(batch, (statement) => statement.sql);
    }
    return splitStatements(text);
  });

const run = (
  state: string,
  input: string | undefined,
): Effect.Effect<string, LocalD1Error, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const statements = yield* statementsOf(input);
    const runtime = yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new Miniflare({
            modules: true,
            script: "",
            log: new NoOpLog(),
            d1Persist: state,
            d1Databases: { DATABASE: "00000000-0000-0000-0000-000000000000" },
          }),
      ),
      (miniflare) => Effect.promise(() => miniflare.dispose()),
    );
    const database = yield* Effect.tryPromise({
      try: () => runtime.getD1Database("DATABASE"),
      catch: fail,
    });
    const results = yield* Effect.tryPromise({
      try: () => database.batch(Arr.map(statements, (sql) => database.prepare(sql))),
      catch: fail,
    });
    return yield* Schema.encodeEffect(ResultsJson)(results).pipe(Effect.mapError(fail));
  }).pipe(Effect.scoped);

const program = Effect.gen(function* () {
  const [state, input] = process.argv.slice(2);
  if (state === undefined) {
    yield* Console.error("usage: node tooling/d1/local.ts <state-dir> [input]");
    process.exitCode = 2;
    return;
  }
  const outcome = yield* Effect.result(run(state, input));
  if (outcome._tag === "Success") {
    process.stdout.write(outcome.success);
    return;
  }
  // The text is the SQLite error, as wrangler prints it. Callers keep it in their work directory.
  const text = yield* Schema.encodeEffect(ErrorJson)({ error: { text: outcome.failure.text } });
  process.stderr.write(text);
  process.exitCode = 1;
});

NodeRuntime.runMain(program.pipe(Effect.provide(NodeServices.layer)));
