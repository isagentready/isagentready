/**
 * The benchmark commands of an operator, as the Mix tasks
 * `isagentready.benchmark.create` and `isagentready.benchmark.publish` had them:
 *
 *   create --version <v> --cohort <c> --methodology <m> --rescan-at <ISO 8601>
 *          [--profile <p>] [--analysis <a>]
 *   publish --version <v> --confirm
 *
 * A created wave needs no message: the Cron Trigger of the Worker finds its
 * rescans and its finalize in the database (`dueWaveWork`).
 */
import { parseCreateArguments, parsePublishArguments } from "@isagentready/benchmarks/cli";
import { createWave, publishWave } from "@isagentready/benchmarks/waves";
import type { Benchmarks } from "@isagentready/db/Benchmarks";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

/** A command that failed, with the text that the tool prints. */
class CommandFailed extends Schema.TaggedError<CommandFailed>()(
  "@isagentready/benchmark-tool/CommandFailed",
  { message: Schema.String },
) {}

/**
 * The reason of a refusal (`WaveRefused`, `PublishRefused`) or a problem
 * code, as the Mix tasks printed the reason atom. Another error prints its
 * tag and its message, so a D1 error (for example a unique version) shows.
 */
const stringField = (error: unknown, key: string): string | undefined =>
  Predicate.hasProperty(error, key) && Predicate.isString(error[key]) && error[key] !== ""
    ? error[key]
    : undefined;

const reasonOf = (error: unknown): string => {
  const tag = stringField(error, "_tag") ?? String(error);
  const message = stringField(error, "message");
  return (
    stringField(error, "reason") ??
    stringField(error, "problem") ??
    (message === undefined ? tag : `${tag}: ${message}`)
  );
};

const failWith =
  (prefix: string) =>
  (error: unknown): CommandFailed =>
    new CommandFailed({ message: `${prefix}: ${reasonOf(error)}` });

/** The line that the tool prints for an unknown command. */
export const usage = "usage: isagentready-benchmark create|publish <options>";

/** Whether the tool knows the command. It checks this before it reads the D1 settings. */
export const isCommand = (command: string | undefined): boolean =>
  command === "create" || command === "publish";

/** Runs one command and returns the line that the tool prints. */
export const runCommand = (
  args: ReadonlyArray<string>,
): Effect.Effect<string, CommandFailed, Benchmarks> => {
  const [command, ...rest] = args;
  switch (command) {
    case "create":
      return Effect.gen(function* () {
        const input = yield* parseCreateArguments(rest);
        const { report } = yield* createWave(input);
        return `Created benchmark report ${report.version}`;
      }).pipe(Effect.mapError(failWith("benchmark creation failed")));
    case "publish":
      return Effect.gen(function* () {
        const input = yield* parsePublishArguments(rest);
        const report = yield* publishWave(input.version, input.confirmed);
        return `Published benchmark report ${report.version}`;
      }).pipe(Effect.mapError(failWith("benchmark publication failed")));
    default:
      return Effect.fail(new CommandFailed({ message: usage }));
  }
};
