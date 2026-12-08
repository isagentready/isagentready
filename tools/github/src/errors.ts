import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** A failed GitHub check: a missing input, an unreadable file or a failed GitHub request. */
export class GithubCheckError extends Schema.TaggedError<GithubCheckError>()(
  "@isagentready/github-checks/GithubCheckError",
  { message: Schema.String },
) {}

/** Sets the exit code of the process. */
export const exitWith = (code: number): Effect.Effect<void> =>
  Effect.sync(() => {
    process.exitCode = code;
  });

/**
 * Prints a `GithubCheckError` and exits with code 2. Code 1 stays for a check
 * that ran and found a problem.
 */
export const reportCheckError = <A, R>(
  self: Effect.Effect<A, GithubCheckError, R>,
): Effect.Effect<A | void, never, R> =>
  Effect.catchTag(self, "@isagentready/github-checks/GithubCheckError", (error) =>
    Effect.andThen(Console.error(error.message), exitWith(2)),
  );
