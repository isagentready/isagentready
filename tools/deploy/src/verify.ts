/**
 * The check after `alchemy deploy` (issue #242). The decisions are in `check.ts`. This module
 * reads the bundle folder, the stack outputs and `/health/detailed`.
 */
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Str from "effect/String";
import {
  apiBundleDirectory,
  checkApiBundle,
  DEFAULT_STACK,
  ENTRY_NAMES,
  healthIsOk,
  isModuleFile,
  outputReadArgs,
  stackNameOf,
  websiteUrl,
  type DeployTarget,
  type ResolvedTarget,
} from "./check.ts";
import { loadParser } from "./parser.ts";
import { alchemyEnv, DeployError } from "./plan.ts";

/**
 * The settings of the check: how often it requests `/health/detailed`, the wait between two
 * requests, the time limit of one request with its body, and the command that reads the stack
 * outputs.
 */
export interface VerifyOptions {
  readonly attempts: number;
  readonly spacing: Duration.Input;
  readonly requestTimeout: Duration.Input;
  readonly alchemy: string;
}

/** A new version can need some seconds before each edge location runs it. */
const DEFAULT_OPTIONS: VerifyOptions = {
  attempts: 20,
  spacing: "3 seconds",
  requestTimeout: "10 seconds",
  alchemy: "alchemy",
};
const BODY_PREVIEW = 200;

/** The route of the health check in the messages. The messages do not print the URL. */
const ROUTE = "/health/detailed of the Website Worker";

/**
 * Checks the API bundle in `directory`. Alchemy builds the bundle only when the Worker changed:
 * an entry from before `startedAt`, an empty folder or no folder means that this deploy uploaded
 * no new API code. Each other error of the folder fails. A folder with files but without an entry
 * (`ENTRY_NAMES`) fails too: the output has a new name, and the check must change with it.
 */
export const checkShippedBundle = (
  directory: string,
  startedAt: DateTime.Utc,
): Effect.Effect<void, DeployError | PlatformError.PlatformError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const skip = Console.log(
      // The folder name holds the stack name from the config file, so the line does not print it.
      "API bundle check: this deploy built no new API bundle, so the check is skipped.",
    );
    const names = yield* fs.readDirectory(directory).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed([]),
      ),
    );
    if (Arr.isArrayEmpty(names)) {
      return yield* skip;
    }
    const entry = Arr.findFirst(ENTRY_NAMES, (name) => Arr.contains(names, name));
    if (Option.isSome(entry)) {
      const info = yield* fs.stat(`${directory}/${entry.value}`);
      const built = Option.getOrElse(info.mtime, () => DateTime.toDateUtc(startedAt));
      if (built.getTime() < DateTime.toEpochMillis(startedAt)) {
        return yield* skip;
      }
    }
    const files = yield* Effect.forEach(
      Arr.filter(names, isModuleFile),
      (name) =>
        Effect.map(fs.readFileString(`${directory}/${name}`), (source) => ({ name, source })),
      { concurrency: 4 },
    );
    yield* checkApiBundle(files, yield* loadParser("API bundle check"));
    yield* Console.log("API bundle check: the start loads the init only with a dynamic import.");
  });

/**
 * One request to `/health/detailed`. It fails when the answer is not 200 `{"status":"ok"}`. The
 * client follows no redirect: the answer must come from the Website Worker of the stage. One time
 * limit covers the request and the body: a stalled answer interrupts the request and fails.
 */
const requestHealth = (url: string, timeout: Duration.Input): Effect.Effect<void, DeployError> =>
  Effect.gen(function* () {
    // The URL holds the stack name of the config and the stage, and the message of an HTTP client
    // error holds the URL. The messages name the route and the reason only (issue #198).
    const noAnswer = (error: HttpClientError.HttpClientError): DeployError =>
      new DeployError({ message: `${ROUTE} gave no answer (${error.reason._tag}).` });
    const client = yield* HttpClient.HttpClient;
    const answer = yield* Effect.gen(function* () {
      const response = yield* client.get(url);
      const body = yield* response.text;
      return { status: response.status, body };
    }).pipe(
      Effect.mapError(noAnswer),
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new DeployError({
              message: `${ROUTE} gave no full answer within ${Duration.format(Duration.fromInputUnsafe(timeout))}.`,
            }),
          ),
      }),
    );
    if (!healthIsOk(answer.status, answer.body)) {
      return yield* new DeployError({
        message: `${ROUTE} gave ${answer.status}: ${Str.slice(0, BODY_PREVIEW)(Str.trim(answer.body))}`,
      });
    }
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );

/**
 * Resolves the stack name of a deploy target before Alchemy starts. The default config
 * (`alchemy.run.ts`) uses `DEFAULT_STACK` without reading files or loading `oxc-parser`. An
 * alternate config is parsed statically so the check after the deploy reads the deployed stack.
 */
export const resolveTarget = (
  target: DeployTarget,
): Effect.Effect<ResolvedTarget, DeployError, FileSystem.FileSystem | Path.Path> => {
  const configPath = target.config;
  if (configPath === null) {
    return Effect.succeed({ ...target, stack: DEFAULT_STACK });
  }
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const resolvedPath = path.resolve(configPath);
    const source = yield* fs.readFileString(resolvedPath).pipe(
      Effect.mapError(
        () =>
          new DeployError({
            message: "stack-deploy cannot read the Alchemy config file.",
          }),
      ),
    );
    const parse = yield* loadParser("Stack config check");
    const stack = yield* stackNameOf(resolvedPath, source, parse);
    return { ...target, stack };
  });
};

/**
 * Requests `/health/detailed` of the Website Worker until it gives 200 `{"status":"ok"}`. The
 * route calls the API Worker, so the request runs the init of the API Worker.
 */
const checkHealth = (
  target: ResolvedTarget,
  options: VerifyOptions,
): Effect.Effect<
  void,
  DeployError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const outputs = yield* spawner.string(
      ChildProcess.make(options.alchemy, [...outputReadArgs(target)], {
        env: alchemyEnv(""),
        extendEnv: true,
        stderr: "inherit",
      }),
    );
    const url = `${yield* websiteUrl(outputs)}/health/detailed`;
    yield* requestHealth(url, options.requestTimeout).pipe(
      Effect.retry({ schedule: Schedule.spaced(options.spacing), times: options.attempts - 1 }),
      Effect.mapError(
        (error) =>
          new DeployError({
            message: `Health check: the deploy ran, but the API Worker does not answer. ${error.message}\nRead the logs of the API Worker and deploy a fix or roll back.`,
          }),
      ),
    );
    yield* Console.log(`Health check: ${ROUTE} gave 200 {"status":"ok"}.`);
  });

/** The checks after a deploy that started at `startedAt`. Each failure is a deploy error. */
export const verifyDeploy = (
  target: ResolvedTarget,
  startedAt: DateTime.Utc,
  options: VerifyOptions = DEFAULT_OPTIONS,
): Effect.Effect<
  void,
  DeployError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    yield* checkShippedBundle(apiBundleDirectory(target), startedAt);
    yield* checkHealth(target, options);
  });
