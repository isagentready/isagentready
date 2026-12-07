/**
 * The benchmark tool of an operator with D1 access. It reads the D1
 * database from the environment:
 *
 *   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID, CLOUDFLARE_API_TOKEN
 *
 * The token needs D1 edit access to that database only. See `Commands.ts`
 * for the commands.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import { Benchmarks } from "@isagentready/db/Benchmarks";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { isCommand, runCommand, usage } from "./Commands.ts";
import { d1HttpLayer } from "./D1Http.ts";

/** The D1 settings are missing or empty. */
class MissingSettings extends Schema.TaggedError<MissingSettings>()(
  "@isagentready/benchmark-tool/MissingSettings",
  { message: Schema.String },
) {}

const settings = Effect.gen(function* () {
  return {
    accountId: yield* Config.String("CLOUDFLARE_ACCOUNT_ID"),
    databaseId: yield* Config.String("CLOUDFLARE_D1_DATABASE_ID"),
    apiToken: yield* Config.Redacted("CLOUDFLARE_API_TOKEN"),
  };
}).pipe(
  Effect.mapError(
    () =>
      new MissingSettings({
        message:
          "set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_D1_DATABASE_ID and CLOUDFLARE_API_TOKEN to reach the D1 database",
      }),
  ),
);

const databaseLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { accountId, databaseId, apiToken } = yield* settings;
    return Benchmarks.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          d1HttpLayer({ accountId, databaseId, apiToken }),
          SecureRandom.layerWebCrypto,
        ),
      ),
      Layer.provide(FetchHttpClient.layer),
    );
  }),
);

const args = process.argv.slice(2);

/**
 * Prints the result line once. A failure sets exit code 1 and prints no
 * second report, so the operator sees one line for one outcome.
 */
const program: Effect.Effect<void> = isCommand(args[0])
  ? runCommand(args).pipe(
      Effect.provide(databaseLayer),
      Effect.matchEffect({
        onFailure: (error) =>
          Effect.andThen(
            Console.error("message" in error ? error.message : String(error)),
            Effect.sync(() => {
              process.exitCode = 1;
            }),
          ),
        onSuccess: (line) => Console.log(line),
      }),
    )
  : Effect.andThen(
      Console.error(usage),
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    );

NodeRuntime.runMain(program);
