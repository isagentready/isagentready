/**
 * The file in which the scripts of `tools/deploy/bin` pass the arguments to an entry, as the
 * scripts write it: each argument with a NUL byte at the end. The entry removes the file.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";

export const argumentsFile = (
  args: ReadonlyArray<string>,
): Effect.Effect<
  { readonly STACK_ARGUMENTS_FILE: string },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Scope.Scope
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.makeTempFileScoped({ prefix: "stack-arguments-" });
    yield* fs.writeFileString(
      file,
      Arr.join(
        Arr.map(args, (arg) => `${arg}\u0000`),
        "",
      ),
    );
    return { STACK_ARGUMENTS_FILE: file };
  });
