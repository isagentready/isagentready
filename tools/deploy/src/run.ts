/**
 * The process helpers of the entries of this tool (`main.ts` for `stack-deploy`,
 * `destroy.ts` for `stack-destroy`).
 */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Arr from "effect/Array";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Str from "effect/String";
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

/** Prints a fixed text and makes the process end with exit code 1. */
const fail = (text: string): Effect.Effect<void> =>
  Console.error(text).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );

/**
 * Runs an entry. A deploy error prints its message and sets exit code 1. A coverage step error
 * prints its message and sets `DEPLOYED_WITH_COVERAGE_FAILURE`.
 *
 * A platform error or a defect prints only fixed text. The message of a platform error holds the
 * command line of a process that did not start, with each argument (public issue #186). A
 * platform error names the module and the method that failed, which are names in the code.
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
        PlatformError: (error) =>
          fail(
            `${error.reason.module}.${error.reason.method} failed (${error.reason._tag}). The entry does not print the details, because they can hold an argument.`,
          ),
      }),
      Effect.catchDefect(() =>
        fail(
          "The entry stopped with an unexpected error. The entry does not print the details, because they can hold an argument.",
        ),
      ),
      Effect.provide(NodeServices.layer),
    ),
  );

/** The variable that names the file with the arguments of an entry (`tools/deploy/bin`). */
const ARGUMENTS_FILE_VARIABLE = "STACK_ARGUMENTS_FILE";

const NO_ARGUMENTS = new DeployError({
  message:
    "Start this entry with tools/deploy/bin/stack-deploy or tools/deploy/bin/stack-destroy. The scripts pass the arguments in a file.",
});

/** The start of the name that the scripts give the file (`mktemp` in `tools/deploy/bin`). */
const ARGUMENTS_FILE_PREFIX = "stack-arguments.";

/**
 * The real path of the file of the scripts, or none for another file. The file is a regular file
 * (the path is not a link) with the name of the scripts, directly in the temporary folder
 * (`TMPDIR`, or `/tmp`), owned by this user, and only readable by this user. The check resolves
 * each link in the path, and the entry reads and removes the real path that the check accepted.
 * The entry reads and removes the file, so it accepts no other file: a variable from another
 * environment must not make the entry read or remove another file.
 */
const argumentsFile = (
  path: string,
  variables: NodeJS.ProcessEnv,
): Effect.Effect<Option.Option<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const folder = yield* fs.realPath(variables["TMPDIR"] || "/tmp");
    const link = yield* fs.lstat(path);
    const real = yield* fs.realPath(path);
    const info = yield* fs.lstat(real);
    const accepted =
      link.type === "File" &&
      paths.dirname(real) === folder &&
      Str.startsWith(ARGUMENTS_FILE_PREFIX)(paths.basename(real)) &&
      isPrivateFile(info);
    return accepted ? Option.some(real) : Option.none();
  }).pipe(Effect.orElseSucceed(() => Option.none()));

/** Whether a file is a regular file of this user that no other user can read or write. */
const isPrivateFile = (info: FileSystem.File.Info): boolean =>
  info.type === "File" && (info.mode & 0o077) === 0 && isOwnFile(info);

/** Whether this user owns the file. Without user ids (Windows), each file counts as own. */
const isOwnFile = (info: FileSystem.File.Info): boolean =>
  typeof process.getuid !== "function" || Option.getOrNull(info.uid) === process.getuid();

/**
 * The arguments of a deploy entry (`main.ts`, `destroy.ts`). The scripts in `tools/deploy/bin`
 * write them to a file that only the user can read: each argument ends with a NUL byte. The
 * variable `STACK_ARGUMENTS_FILE` names the file. So no argument is on a command line or in the
 * environment of `varlock` or Node (public issues #186 and #187). Varlock prints the command line
 * when a command does not start, Node can print the environment of a child process
 * (`NODE_DEBUG=child_process`), and Node reads `--env-file` and `--env-file-if-exists` also after
 * the path of the entry. The entry removes the variable and the file before it does anything else.
 * It accepts only a file of the scripts (`argumentsFile`). A refusal holds no argument. A leading
 * U+FEFF stays part of the first argument.
 */
export const entryArguments = (
  variables: NodeJS.ProcessEnv,
): Effect.Effect<ReadonlyArray<string>, DeployError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const given = variables[ARGUMENTS_FILE_VARIABLE];
    delete variables[ARGUMENTS_FILE_VARIABLE];
    const path =
      given === undefined || given === "" ? Option.none() : yield* argumentsFile(given, variables);
    if (Option.isNone(path)) {
      return yield* NO_ARGUMENTS;
    }
    const fs = yield* FileSystem.FileSystem;
    const bytes = yield* fs.readFile(path.value).pipe(Effect.mapError(() => NO_ARGUMENTS));
    yield* fs.remove(path.value).pipe(Effect.mapError(() => NO_ARGUMENTS));
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    const parts = Str.split("\u0000")(text);
    // Each argument ends with NUL, so the last part is empty. Without an argument, the file is empty.
    return Arr.last(parts).pipe(Option.getOrElse(() => "")) === ""
      ? Arr.dropRight(parts, 1)
      : yield* NO_ARGUMENTS;
  });
