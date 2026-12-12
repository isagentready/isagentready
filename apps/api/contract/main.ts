/**
 * `pnpm api:contract`: compares the OpenAPI document of `IsAgentReadyApi`
 * with the published contract `apps/api/contract/openapi.json`, the
 * contract of the Phoenix application.
 *
 * 1. `oasdiff breaking` from the contract to the produced document must
 *    report nothing, also no warning.
 * 2. `oasdiff diff` lists every difference in both directions: a path, a
 *    parameter, a property, a status, a description or an example that one
 *    side has and the other side has not, or has with another value. Each
 *    difference must be in `accepted-differences.json` with its reason, and
 *    each listed difference must still occur.
 *
 * The produced document goes to `node_modules/.cache/oasdiff/openapi.json`.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { contractDocument } from "../src/http/contract/document.ts";
import { AcceptedDifference, compareDifferences, differences } from "./differences.ts";
import { ContractCheckError, oasdiffBinary, runCommand } from "./oasdiff.ts";

const decodeAccepted = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(AcceptedDifference)),
);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const fail = (message: string): ContractCheckError => new ContractCheckError({ message });

/** Step 1: no breaking change, also no warning, from the contract to the produced document. */
const checkBreaking = (oasdiff: string, contract: string, produced: string) =>
  Effect.gen(function* () {
    const breaking = yield* runCommand(oasdiff, [
      "breaking",
      contract,
      produced,
      "--fail-on",
      "WARN",
    ]);
    if (breaking.exitCode !== 0) {
      yield* Console.error(breaking.stdout, breaking.stderr);
      return yield* fail("oasdiff breaking reports a change from the contract.");
    }
  });

/** Fails when a difference is not accepted, or an accepted one no longer occurs. */
const report = (result: {
  readonly unexpected: ReadonlyArray<string>;
  readonly stale: ReadonlyArray<string>;
}): Effect.Effect<void, ContractCheckError> =>
  Effect.gen(function* () {
    yield* Effect.forEach(result.unexpected, (entry) => Console.error(`not accepted: ${entry}`));
    yield* Effect.forEach(result.stale, (entry) =>
      Console.error(`listed, but no longer a difference: ${entry}`),
    );
    if (result.unexpected.length + result.stale.length > 0) {
      return yield* fail(
        "The produced document and the contract differ outside accepted-differences.json.",
      );
    }
  });

/** Step 2: each difference in both directions is an accepted difference, and no more. */
const checkDifferences = (
  oasdiff: string,
  contract: string,
  produced: string,
  acceptedFile: string,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const diff = yield* runCommand(oasdiff, ["diff", contract, produced, "--format", "json"]);
    if (diff.exitCode !== 0) {
      return yield* fail(`oasdiff diff failed: ${diff.stderr}`);
    }
    const tree = yield* decodeJson(Str.trim(diff.stdout) === "" ? "{}" : diff.stdout);
    const accepted = yield* fs.readFileString(acceptedFile).pipe(Effect.flatMap(decodeAccepted));
    yield* report(compareDifferences(differences(tree), accepted));
    return accepted.length;
  });

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "../../..");
  const contract = path.join(import.meta.dirname, "openapi.json");
  const produced = path.join(root, "node_modules/.cache/oasdiff/openapi.json");
  const oasdiff = yield* oasdiffBinary(root);
  const text = yield* encodeJson(contractDocument());
  yield* Effect.andThen(
    fs.makeDirectory(path.dirname(produced), { recursive: true }),
    fs.writeFileString(produced, `${text}\n`),
  ).pipe(Effect.mapError((error) => fail(error.message)));
  yield* checkBreaking(oasdiff, contract, produced);
  const accepted = yield* checkDifferences(
    oasdiff,
    contract,
    produced,
    path.join(import.meta.dirname, "accepted-differences.json"),
  );
  yield* Console.log(
    `The produced document matches the contract (${accepted} accepted differences).`,
  );
}).pipe(
  Effect.mapError((error) => (Schema.is(ContractCheckError)(error) ? error : fail(String(error)))),
);

NodeRuntime.runMain(
  program.pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer))),
);
