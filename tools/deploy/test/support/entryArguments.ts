/**
 * The file in which the scripts of `tools/deploy/bin` pass the arguments to an entry, as the
 * scripts write it: `stack-arguments.<random>` in the temporary folder, only readable by the user,
 * with a NUL byte at the end of each argument. The entry removes the file. The result also holds
 * `TMPDIR`, so that the entry looks in the same folder.
 */
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Random from "effect/Random";
import type * as Scope from "effect/Scope";

export const argumentsFile = (
  args: ReadonlyArray<string>,
): Effect.Effect<
  { readonly STACK_ARGUMENTS_FILE: string; readonly TMPDIR: string },
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | Scope.Scope
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "deploy-arguments-" });
    const file = path.join(folder, `stack-arguments.${yield* Random.nextIntBetween(0, 1_000_000)}`);
    yield* fs.writeFileString(
      file,
      Arr.join(
        Arr.map(args, (arg) => `${arg}\u0000`),
        "",
      ),
      {
        mode: 0o600,
      },
    );
    return { STACK_ARGUMENTS_FILE: file, TMPDIR: folder };
  });
