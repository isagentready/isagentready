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
 * A Worker with page scans (`PAGE_SCANS_ENABLED`) adds their endpoints to the
 * document. `page-scans.json` holds these paths and schemas in full. The
 * document of that Worker must be equal to the produced document plus this
 * file, so the file shows each change of the endpoints in review.
 *
 * The produced documents go to `node_modules/.cache/oasdiff/`.
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { JsonSchema } from "@isagentready/report/json-schema";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Str from "effect/String";
import { contractDocument } from "../src/http/contract/document.ts";
import { AcceptedDifference, compareDifferences, differences } from "./differences.ts";
import { FlagAdditions, flagAdditions, flagDifferences } from "./flagAdditions.ts";
import { ContractCheckError, oasdiffBinary, runCommand } from "./oasdiff.ts";
import { webModelsDocument } from "./webModels.ts";
import {
  AcceptedWebModelDifference,
  breakingChanges,
  compareBreakingChanges,
} from "./webModelsCompatibility.ts";

const decodeAccepted = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(AcceptedDifference)),
);
const decodeAdditions = Schema.decodeUnknownEffect(Schema.fromJsonString(FlagAdditions));
const decodeDocument = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const fail = (message: string): ContractCheckError => new ContractCheckError({ message });

/** Step 1: no breaking change, also no warning, from `contract` to the produced document. */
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
      return yield* fail(`oasdiff breaking reports a change from ${contract}.`);
    }
  });

/** Fails when a difference is not accepted, or an accepted one no longer occurs. */
const report = (
  result: {
    readonly unexpected: ReadonlyArray<string>;
    readonly stale: ReadonlyArray<string>;
  },
  acceptedFile: string,
): Effect.Effect<void, ContractCheckError> =>
  Effect.gen(function* () {
    yield* Effect.forEach(result.unexpected, (entry) => Console.error(`not accepted: ${entry}`));
    yield* Effect.forEach(result.stale, (entry) =>
      Console.error(`listed, but no longer a difference: ${entry}`),
    );
    if (result.unexpected.length + result.stale.length > 0) {
      return yield* fail(`The produced document and the contract differ outside ${acceptedFile}.`);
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
    yield* report(compareDifferences(differences(tree), accepted), acceptedFile);
    return accepted.length;
  });

/** Writes a produced file, so a person can compare it with the committed one. */
const writeProduced = (file: string, value: unknown) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const text = yield* encodeJson(value);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, `${text}\n`);
  });

const copyOf = (document: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(encodeJson(document), decodeDocument);

/** The document with page scans is the document without them plus the committed additions. */
const checkPageScans = (committedFile: string, producedFile: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Copies: the two documents share objects, so a change of the flag in one shows in both.
    const without = yield* copyOf(contractDocument(false));
    const withFlag = yield* copyOf(contractDocument(true));
    yield* writeProduced(producedFile, flagAdditions(without, withFlag));
    const committed = yield* Effect.flatMap(fs.readFileString(committedFile), decodeAdditions);
    const differences = flagDifferences(without, withFlag, committed);
    yield* Effect.forEach(differences, (entry) => Console.error(`page scans differ: ${entry}`));
    if (differences.length > 0) {
      return yield* fail(
        `PAGE_SCANS_ENABLED changes the document outside ${committedFile}. When the change is intended, copy ${producedFile} to it.`,
      );
    }
  });

const JsonSchemaNode: Schema.Codec<JsonSchema> = Schema.Record(
  Schema.String,
  Schema.Union([
    Schema.String,
    Schema.Finite,
    Schema.Boolean,
    Schema.Null,
    Schema.suspend(() => JsonSchemaNode),
    Schema.Array(
      Schema.Union([
        Schema.String,
        Schema.Finite,
        Schema.Boolean,
        Schema.Null,
        Schema.suspend(() => JsonSchemaNode),
      ]),
    ),
  ]),
);
const decodeWebModels = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonSchemaNode));
const decodeAcceptedWebModelDifferences = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(AcceptedWebModelDifference)),
);

const baseWebModelsRef = Config.option(Config.String("GITHUB_BASE_REF")).pipe(
  Effect.orElseSucceed(() => Option.none<string>()),
  Effect.map(
    Option.match({
      onNone: () => "origin/main",
      onSome: (ref) => `origin/${ref}`,
    }),
  ),
);

const readBaseWebModels = (baseRef: string) =>
  Effect.gen(function* () {
    const refExists = yield* runCommand("git", [
      "rev-parse",
      "--verify",
      "--quiet",
      `${baseRef}^{commit}`,
    ]);
    if (refExists.exitCode !== 0) {
      return yield* fail(
        `Base ref ${baseRef} does not exist. Fetch ${baseRef} before running pnpm api:contract.`,
      );
    }
    const fromBase = yield* runCommand("git", [
      "show",
      `${baseRef}:apps/api/contract/web-models.json`,
    ]);
    if (fromBase.exitCode !== 0) {
      yield* Console.log(
        `No baseline apps/api/contract/web-models.json at ${baseRef}; skipping base breaking-change check.`,
      );
      return Option.none<JsonSchema>();
    }
    return Option.some(yield* decodeWebModels(fromBase.stdout));
  });

const readBaseAcceptedDifferences = (baseRef: string) =>
  Effect.gen(function* () {
    const fromBase = yield* runCommand("git", [
      "show",
      `${baseRef}:apps/api/contract/web-model-differences.json`,
    ]);
    return fromBase.exitCode !== 0 ? [] : yield* decodeAcceptedWebModelDifferences(fromBase.stdout);
  });

/**
 * The committed wire-model snapshot must match the live schemas with no drift,
 * and live schemas must have no unaccepted breaking change against the base
 * git ref's `apps/api/contract/web-models.json` when that file exists on the
 * base ref.
 */
const checkWebModels = (committedFile: string, producedFile: string, acceptedFile: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const live = webModelsDocument();
    yield* writeProduced(producedFile, live);
    const committed = yield* Effect.flatMap(fs.readFileString(committedFile), decodeWebModels);
    const produced = yield* Effect.flatMap(encodeJson(live), decodeWebModels);
    if (!Equal.equals(committed, produced)) {
      return yield* fail(
        `Live internal Worker wire models differ from ${committedFile}. When the change is intended, copy ${producedFile} to it.`,
      );
    }
    const accepted = yield* Effect.flatMap(
      fs.readFileString(acceptedFile),
      decodeAcceptedWebModelDifferences,
    );
    const baseRef = yield* baseWebModelsRef;
    const baseline = yield* readBaseWebModels(baseRef);
    const baseAccepted = yield* readBaseAcceptedDifferences(baseRef);
    const breaking = Option.isSome(baseline) ? breakingChanges(baseline.value, live) : [];
    const comparison = compareBreakingChanges(breaking, accepted, baseAccepted);
    yield* Effect.forEach(comparison.unexpected, (entry) =>
      Console.error(`web models breaking (not accepted): ${entry}`),
    );
    yield* Effect.forEach(comparison.stale, (entry) =>
      Console.error(`web models listed in ${acceptedFile}, but no longer occurs: ${entry}`),
    );
    if (comparison.unexpected.length + comparison.stale.length > 0) {
      return yield* fail(
        `Live internal Worker wire models differ from ${baseRef}:apps/api/contract/web-models.json outside ${acceptedFile}. When a breaking change is intended, list it in ${acceptedFile} with a reason.`,
      );
    }
  });

const program = Effect.gen(function* () {
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, "../../..");
  const cache = path.join(root, "node_modules/.cache/oasdiff");
  const oasdiff = yield* oasdiffBinary(root);
  const contract = path.join(import.meta.dirname, "openapi.json");
  const produced = path.join(cache, "openapi.json");
  yield* writeProduced(produced, contractDocument(false));
  yield* checkBreaking(oasdiff, contract, produced);
  const accepted = yield* checkDifferences(
    oasdiff,
    contract,
    produced,
    path.join(import.meta.dirname, "accepted-differences.json"),
  );
  yield* checkPageScans(
    path.join(import.meta.dirname, "page-scans.json"),
    path.join(cache, "page-scans.json"),
  );
  yield* checkWebModels(
    path.join(import.meta.dirname, "web-models.json"),
    path.join(cache, "web-models.json"),
    path.join(import.meta.dirname, "web-model-differences.json"),
  );
  yield* Console.log(
    `The produced document matches the contract (${accepted} accepted differences). The additions of page scans match page-scans.json. Internal Worker wire models match web-models.json.`,
  );
}).pipe(
  Effect.mapError((error) => (Schema.is(ContractCheckError)(error) ? error : fail(String(error)))),
);

NodeRuntime.runMain(
  program.pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer))),
);
