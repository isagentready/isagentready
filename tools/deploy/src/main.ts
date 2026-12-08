/**
 * The entry of `pnpm stack:deploy`. It runs inside `varlock run`, so the environment holds the
 * values of the stage (`.env.schema`). The arguments go to `alchemy deploy`, for example
 * `--stage preview`.
 *
 * Without a Fallow Cloud key, the script runs only `alchemy deploy`. With the keys, it does the
 * steps of docs/operations/fallow-cloud.md for one commit SHA:
 *
 * 1. Refuse a tree with changes, so that `HEAD` is the deployed code.
 * 2. Upload the static inventory of `HEAD` (`fallow coverage upload-inventory`), limited to the
 *    files of the runner bundles (`inventory.ts`): only the runners send coverage.
 * 3. Deploy with `FALLOW_COMMIT_SHA` set to `HEAD`. The runner containers send coverage for it.
 * 4. Register the deployment of `HEAD` with Fallow Cloud.
 *
 * The full key stays in this process and in the environment of `fallow`. No step prints it.
 *
 * After each deploy, the script checks the API Worker (`verify.ts`, issue #242): the shipped
 * bundle loads the init only with a dynamic import, and `/health/detailed` of the Website Worker
 * gives 200 `{"status":"ok"}`. The deploy fails when a check fails.
 *
 * Before each step, the script refuses a stage that does not match `ISAGENTREADY_ENV`
 * (`stages.ts`): the production stage `prd` deploys only with the production values.
 */
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Result from "effect/Result";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  alchemyEnv,
  commitSha,
  DeployError,
  deployPlan,
  deploysNothing,
  inventoryArgs,
  requireCleanTree,
  resolveFallowProjectId,
  waitCommand,
  type DeployPlan,
} from "./plan.ts";
import { deployTarget, type DeployTarget } from "./check.ts";
import { inventoryScope, trackedPaths } from "./inventory.ts";
import { run, runEntry } from "./run.ts";
import { guardCommand } from "./stages.ts";
import { verifyDeploy } from "./verify.ts";

/** The output of a git command. */
const git = (args: ReadonlyArray<string>) =>
  Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
    spawner.string(ChildProcess.make("git", [...args])),
  );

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

const deployWithCoverage = (
  plan: Extract<DeployPlan, { _tag: "WithCoverage" }>,
  projectId: string,
  deployArgs: ReadonlyArray<string>,
  target: DeployTarget,
) =>
  Effect.gen(function* () {
    // Each untracked file counts, also with `status.showUntrackedFiles=no`: Fallow reads it.
    yield* requireCleanTree(yield* git(["status", "--porcelain", "--untracked-files=all"]));
    const sha = yield* commitSha(yield* git(["rev-parse", "HEAD"]));
    yield* Console.log(`Fallow Cloud: the deploy sends coverage for ${sha}.`);
    const fs = yield* FileSystem.FileSystem;
    const tracked = trackedPaths(yield* git(["ls-files", "--stage", "-z"]));
    const scope = yield* inventoryScope(tracked, (path) =>
      fs
        .readFileString(path)
        .pipe(
          Effect.mapError(
            () => new DeployError({ message: `The inventory scope cannot read ${path}.` }),
          ),
        ),
    );
    yield* Console.log(
      `Fallow Cloud: the inventory holds the ${scope.files.length} files of the runner bundles.`,
    );
    yield* run("fallow", inventoryArgs(projectId, sha, scope.excludes), {
      FALLOW_API_URL: plan.endpoint,
    });
    const startedAt = yield* DateTime.now;
    yield* run("alchemy", ["deploy", ...deployArgs], alchemyEnv(sha));
    // The deploy ran, so the check runs also when the registration fails. A failed registration
    // still ends the script with exit code 1, after the check. Each error prints once: the entry
    // prints the error that ends the script.
    const registration = yield* Effect.result(registerDeployment(plan, projectId, sha));
    if (Result.isSuccess(registration)) {
      yield* Console.log(
        `Fallow Cloud: deployment ${sha} registered. After the first traffic, run:\n  ${waitCommand(sha, projectId)}`,
      );
    }
    const verification = yield* Effect.result(verifyDeploy(target, startedAt));
    if (Result.isFailure(registration)) {
      if (Result.isFailure(verification)) {
        yield* Console.error(registration.failure.message);
        return yield* verification.failure;
      }
      return yield* registration.failure;
    }
    if (Result.isFailure(verification)) {
      return yield* verification.failure;
    }
  });

const program = Effect.gen(function* () {
  const deployArgs = process.argv.slice(2);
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
  if (plan._tag === "WithoutCoverage") {
    const startedAt = yield* DateTime.now;
    yield* run("alchemy", ["deploy", ...deployArgs], {});
    yield* verifyDeploy(target, startedAt);
    return;
  }
  yield* deployWithCoverage(plan, resolveFallowProjectId(process.env), deployArgs, target);
});

runEntry(program);
