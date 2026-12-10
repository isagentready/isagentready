/**
 * The process helpers of the entries of this tool (`main.ts` for `pnpm stack:deploy`,
 * `destroy.ts` for `pnpm stack:destroy`).
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import { ChildProcess } from "effect/process";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { CoverageStepError, DEPLOYED_WITH_COVERAGE_FAILURE, DeployError } from "./plan.ts";

/** The wait between SIGTERM and SIGKILL when a command passes its time limit. */
const FORCE_KILL_AFTER = "5 seconds";

/**
 * Runs a command with the output on this terminal, and fails when it exits with another code than 0.
 * With `timeLimit`, the command also fails when it runs longer. The script then sends SIGTERM to
 * the process group, and SIGKILL after `FORCE_KILL_AFTER`, so a process that ignores SIGTERM and
 * each child of it also stop.
 */
export const run = (
  command: string,
  args: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
  timeLimit?: Duration.Input,
): Effect.Effect<
  void,
  DeployError | PlatformError.PlatformError,
  ChildProcessSpawner.ChildProcessSpawner
> => {
  const name = `${command} ${args[0] ?? ""}`;
  const step = Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const exitCode = yield* spawner.exitCode(
      ChildProcess.make(command, [...args], {
        env,
        extendEnv: true,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
        ...(timeLimit === undefined ? {} : { forceKillAfter: FORCE_KILL_AFTER }),
      }),
    );
    if (exitCode !== 0) {
      return yield* new DeployError({
        message: `${name} ended with exit code ${exitCode}.`,
        exitCode,
      });
    }
  });
  return timeLimit === undefined
    ? step
    : step.pipe(
        Effect.timeoutOrElse({
          duration: timeLimit,
          orElse: () =>
            Effect.fail(
              new DeployError({
                message: `${name} did not end within ${Duration.format(Duration.fromInputUnsafe(timeLimit))}.`,
              }),
            ),
        }),
      );
};

/** Prints the message of an error and makes the process end with `exitCode`. */
const report =
  (exitCode: number) =>
  (error: DeployError | CoverageStepError): Effect.Effect<void> =>
    Console.error(error.message).pipe(
      Effect.andThen(
        Effect.sync(() => {
          process.exitCode = exitCode;
        }),
      ),
    );

/**
 * Runs an entry. A deploy error prints its message and sets exit code 1. A coverage step error
 * prints its message and sets `DEPLOYED_WITH_COVERAGE_FAILURE`.
 */
export const runEntry = (
  program: Effect.Effect<
    void,
    DeployError | CoverageStepError | PlatformError.PlatformError,
    NodeServices.NodeServices
  >,
): void =>
  NodeRuntime.runMain(
    program.pipe(
      Effect.catchTags({
        "@isagentready/deploy-tool/DeployError": report(1),
        "@isagentready/deploy-tool/CoverageStepError": report(DEPLOYED_WITH_COVERAGE_FAILURE),
      }),
      Effect.provide(NodeServices.layer),
    ),
  );
