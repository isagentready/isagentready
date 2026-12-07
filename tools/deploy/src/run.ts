/**
 * The process helpers of the entries of this tool (`main.ts` for `pnpm stack:deploy`,
 * `destroy.ts` for `pnpm stack:destroy`).
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { DeployError } from "./plan.ts";

/** Runs a command with the output on this terminal, and fails when it exits with another code than 0. */
export const run = (
  command: string,
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
): Effect.Effect<
  void,
  DeployError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const exitCode = yield* spawner.exitCode(
      ChildProcess.make(command, [...args], {
        env,
        extendEnv: true,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }),
    );
    if (exitCode !== 0) {
      return yield* new DeployError({
        message: `${command} ${args[0] ?? ""} ended with exit code ${exitCode}.`,
      });
    }
  });

/** Prints the message of a deploy error and makes the process end with exit code 1. */
const report = (error: DeployError): Effect.Effect<void> =>
  Console.error(error.message).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );

/** Runs an entry: a deploy error prints its message and sets exit code 1. */
export const runEntry = (
  program: Effect.Effect<
    void,
    DeployError | PlatformError.PlatformError,
    NodeServices.NodeServices
  >,
): void =>
  NodeRuntime.runMain(
    program.pipe(
      Effect.catchTag("@isagentready/deploy-tool/DeployError", report),
      Effect.provide(NodeServices.layer),
    ),
  );
