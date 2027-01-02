/**
 * The entry of `tools/deploy/bin/stack-deploy`. It runs inside `varlock run`, so the environment holds the
 * values of the stage (`.env.schema`). The arguments go to `alchemy deploy`, for example
 * `--stage preview`.
 *
 * Without a Fallow Cloud key, the script runs only `alchemy deploy`. With the keys, it does the
 * steps of docs/operations/fallow-cloud.md for one commit SHA:
 *
 * 1. Refuse a tree with changes, so that `HEAD` is the deployed code.
 * 2. Upload the static inventory of `HEAD` (`fallow coverage upload-inventory --with-callers`).
 *    `inventory.ts` limits the function list to the runner bundles; caller edges and routes still
 *    cover the whole repository. A failed upload does not stop the deploy.
 * 3. Deploy with `FALLOW_COMMIT_SHA` set to `HEAD`. The runner containers send coverage for it.
 * 4. When browser coverage is enabled, upload the hidden client source maps and the compact
 *    browser coverage manifest (`.fallow/coverage-manifest.json`) to Fallow Cloud.
 * 5. Register the deployment of `HEAD` with Fallow Cloud. A failed registration does not stop the
 *    check after the deploy.
 *
 * A failed Fallow Cloud step does not stop the deploy or the check. When the deploy and the check
 * pass, a failed Fallow Cloud step ends the script with exit code `DEPLOYED_WITH_COVERAGE_FAILURE`
 * (75), not 1. So an outage of Fallow Cloud never blocks a deploy, the operator still sees the
 * failure, and a caller can tell "deployed" from "not deployed". A failed deploy or check ends the
 * script with exit code 1.
 *
 * The full key stays in this process and in the environment of `fallow`. No step prints it.
 *
 * After each deploy, the script checks the API Worker (`verify.ts`, issue #242): the shipped
 * bundle loads the init only with a dynamic import, and `/health/detailed` of the Website Worker
 * gives 200 `{"status":"ok"}`. The deploy fails when a check fails.
 *
 * Before the deploy, the script removes the bundle chunks of earlier deploys from the build folders
 * of the runner images (`imageContexts.ts`).
 *
 * Before each step, the script refuses a stage that does not match `ISAGENTREADY_ENV`
 * (`stages.ts`): the production stage `prd` deploys only with the production values.
 *
 * The inventory scope and the API bundle check load `oxc-parser` only when they run (`parser.ts`).
 * Without the native binding of the parser, the inventory upload fails and the deploy continues.
 * The bundle check then fails when this deploy built a new API bundle, so that bundle is not
 * accepted without a check.
 */
import { uploadCoverageManifest } from "@fallow-cli/beacon/coverage-plugin";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  alchemyEnv,
  BROWSER_COVERAGE_MANIFEST_PATH,
  commitSha,
  coverageManifestFailure,
  CoverageStepError,
  DEPLOYED_WITH_COVERAGE_FAILURE,
  DeployError,
  deployPlan,
  deploysNothing,
  inventoryArgs,
  inventoryFailure,
  requireCleanTree,
  resolveFallowProjectId,
  sourceMapsArgs,
  sourceMapsFailure,
  staticFindingsArgs,
  staticFindingsFailure,
  waitCommand,
  type DeployPlan,
} from "./plan.ts";
import { deployTarget, type ResolvedTarget } from "./check.ts";
import { clearImageContexts } from "./imageContexts.ts";
import { inventoryScope, trackedPaths } from "./inventory.ts";
import { loadParser } from "./parser.ts";
import { entryArguments, run, runEntry } from "./run.ts";
import { guardCommand } from "./stages.ts";
import { resolveTarget, verifyDeploy } from "./verify.ts";

/** The output of a git command. */
const git = (args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.string(ChildProcess.make("git", [...args])),
  );

/**
 * The time limit of the inventory upload. A stalled upload must not hold the deploy (issue #366).
 * The limit leaves room for a slow upload, and the hourly deploy still runs within its hour.
 */
const INVENTORY_TIME_LIMIT = "10 minutes";

/** Tells Fallow Cloud that the stage now runs `sha`, with the full key. */
const registerDeployment = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  sha: string,
): Effect.Effect<void, DeployError> =>
  Effect.gen(function* () {
    const request = yield* HttpClientRequest.post(`${plan.endpoint}/v1/deployments`).pipe(
      HttpClientRequest.bearerToken(plan.apiKey),
      HttpClientRequest.bodyJson({ repo: projectId, gitSha: sha }),
    );
    const client = HttpClient.filterStatusOk(yield* HttpClient.HttpClient);
    yield* client.execute(request);
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(
      () =>
        new DeployError({
          message: `Fallow Cloud did not register the deployment of ${sha}. Register it again with a new deploy.`,
        }),
    ),
  );

/**
 * Uploads the static inventory of `sha`. Each failure, also a scope that the script cannot read or
 * a `fallow` that does not start, becomes one deploy error that names the step.
 */
const uploadInventory = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  sha: string,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const tracked = trackedPaths(yield* git(["ls-files", "--stage", "-z"]));
    const parse = yield* loadParser("The inventory scope");
    const scope = yield* inventoryScope(
      tracked,
      (path) =>
        fs
          .readFileString(path)
          .pipe(
            Effect.mapError(
              () =>
                new DeployError({ message: "The inventory scope cannot read one of its modules." }),
            ),
          ),
      parse,
      { includeBrowser: plan.browserCoverage },
    );
    const surfaces = plan.browserCoverage
      ? "runner, API Worker and browser"
      : "runner and API Worker";
    yield* Console.log(
      `Fallow Cloud: the inventory holds the ${scope.files.length} files of the ${surfaces} bundles.`,
    );
    yield* run(
      "fallow",
      inventoryArgs(projectId, sha, scope.excludes),
      { FALLOW_API_URL: plan.endpoint },
      INVENTORY_TIME_LIMIT,
    );
  }).pipe(Effect.mapError((error) => inventoryFailure(sha, error)));

const uploadStaticFindings = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  sha: string,
) =>
  Effect.gen(function* () {
    yield* Console.log(`Fallow Cloud: uploading static findings for ${sha}.`);
    yield* run(
      "fallow",
      staticFindingsArgs(projectId, sha),
      { FALLOW_API_URL: plan.endpoint },
      INVENTORY_TIME_LIMIT,
    );
  }).pipe(Effect.mapError((error) => staticFindingsFailure(sha, error)));

const uploadSourceMaps = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  sha: string,
) =>
  Effect.gen(function* () {
    yield* Console.log(`Fallow Cloud: uploading client source maps for ${sha}.`);
    yield* run(
      "fallow",
      sourceMapsArgs(projectId, sha, plan.endpoint),
      { FALLOW_API_URL: plan.endpoint },
      INVENTORY_TIME_LIMIT,
    );
  }).pipe(Effect.mapError((error) => sourceMapsFailure(sha, error)));

const uploadBrowserCoverageManifest = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  sha: string,
): Effect.Effect<void, DeployError> =>
  Effect.gen(function* () {
    yield* Console.log(`Fallow Cloud: uploading browser coverage manifest for ${sha}.`);
    const uploaded = yield* Effect.tryPromise({
      try: () =>
        uploadCoverageManifest({
          endpoint: plan.endpoint,
          apiKey: Redacted.value(plan.apiKey),
          repo: projectId,
          gitSha: sha,
          manifestPath: BROWSER_COVERAGE_MANIFEST_PATH,
        }),
      catch: (error) => coverageManifestFailure(sha, error),
    });
    yield* Console.log(
      `Fallow Cloud: uploaded browser coverage manifest for ${sha} (${uploaded.fileCount} files, ${uploaded.functionCount} functions).`,
    );
  });

/**
 * Deploys with coverage. The Fallow Cloud steps (inventory upload, client source maps,
 * registration) never stop the deploy or the check after it (issue #366). A failed deploy or a
 * failed check is the error that ends the script (exit code 1), because it is the most important
 * one. When the deploy and the check pass, a failed Fallow Cloud step ends the script with a
 * `CoverageStepError` (exit code 75). The entry prints the error that ends the script, and this
 * function prints each other error, so each error prints once.
 */
const deployWithCoverage = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  deployArgs: ReadonlyArray<string>,
  target: ResolvedTarget,
) =>
  Effect.gen(function* () {
    // Each untracked file counts, also with `status.showUntrackedFiles=no`: Fallow reads it.
    yield* requireCleanTree(yield* git(["status", "--porcelain", "--untracked-files=all"]));
    const sha = yield* commitSha(yield* git(["rev-parse", "HEAD"]));
    yield* Console.log(`Fallow Cloud: the deploy sends coverage for ${sha}.`);
    const inventory = yield* Effect.result(uploadInventory(plan, projectId, sha));
    const staticFindings = yield* Effect.result(uploadStaticFindings(plan, projectId, sha));
    const startedAt = yield* DateTime.now;
    const deploy = yield* Effect.result(run("alchemy", ["deploy", ...deployArgs], alchemyEnv(sha)));
    if (Result.isFailure(deploy)) {
      yield* Effect.forEach(Arr.getFailures([inventory, staticFindings]), (error) =>
        Console.error(error.message),
      );
      return yield* deploy.failure;
    }
    const sourceMaps = plan.browserCoverage
      ? yield* Effect.result(uploadSourceMaps(plan, projectId, sha))
      : Result.succeed(undefined);
    const coverageManifest = plan.browserCoverage
      ? yield* Effect.result(uploadBrowserCoverageManifest(plan, projectId, sha))
      : Result.succeed(undefined);
    const registration = yield* Effect.result(registerDeployment(plan, projectId, sha));
    if (Result.isSuccess(registration)) {
      yield* Console.log(
        `Fallow Cloud: deployment ${sha} registered. After the first traffic, run:\n  ${waitCommand(sha, projectId)}`,
      );
    }
    const verification = yield* Effect.result(verifyDeploy(target, startedAt));
    const coverageFailures = Arr.getFailures([
      inventory,
      staticFindings,
      sourceMaps,
      coverageManifest,
      registration,
    ]);
    if (Result.isFailure(verification)) {
      yield* Effect.forEach(coverageFailures, (error) => Console.error(error.message));
      return yield* verification.failure;
    }
    if (Arr.isReadonlyArrayNonEmpty(coverageFailures)) {
      yield* Effect.forEach(coverageFailures, (error) => Console.error(error.message));
      return yield* new CoverageStepError({
        message: `The requested deploy and the check passed for ${sha}. A Fallow Cloud step failed, so the script ends with exit code ${DEPLOYED_WITH_COVERAGE_FAILURE}.`,
      });
    }
  });

const program = Effect.gen(function* () {
  const deployArgs = yield* entryArguments(process.env);
  yield* guardCommand(deployArgs, process.env);
  // The check after the deploy reads the stack of this target, so a target that the tool cannot
  // read with certainty stops the command before Alchemy starts.
  const target = yield* deployTarget(deployArgs);
  const plan = yield* deployPlan(process.env);
  if (deploysNothing(deployArgs)) {
    if (plan._tag === "WithoutCoverage") {
      yield* run("alchemy", ["deploy", ...deployArgs], {});
      return;
    }
    yield* Console.log("Fallow Cloud: this run deploys nothing, so it sends no coverage step.");
    yield* run("alchemy", ["deploy", ...deployArgs], alchemyEnv(""));
    return;
  }
  const resolved = yield* resolveTarget(target);
  yield* clearImageContexts(resolved);
  if (plan._tag === "WithoutCoverage") {
    const startedAt = yield* DateTime.now;
    yield* run("alchemy", ["deploy", ...deployArgs], {});
    yield* verifyDeploy(resolved, startedAt);
    return;
  }
  yield* deployWithCoverage(plan, resolveFallowProjectId(process.env), deployArgs, resolved);
});

runEntry(program);
